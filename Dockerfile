FROM node:24-alpine AS build
WORKDIR /app
# Lockfile first so the install layer is only re-run when the dependencies change.
# `npm ci` installs exactly what the lockfile pins and fails when it is out of sync with
# package.json - unlike a plain `npm install`, which would silently resolve something newer.
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Build for a plain Node server instead of the default Cloudflare target.
ENV NITRO_PRESET=node-server
RUN npm run build
# The commit this checkout is on, for the Settings page.
RUN node scripts/build-commit.mjs deployment/commit

# The people filter's image model (src/entities/media/people-filter.ts): the picture half of CLIP
# ViT-B/32 (MIT), 89 MB. Pinned to a revision and to its bytes; the build stops if either changed.
FROM node:24-alpine AS vision
ADD --checksum=sha256:b95448754a6ae56964ec80c570c80bb9863787ee85f51b664abed8c0e5f22a7a \
    https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/6b7c523703ae26e39be4b03774966f8571c7f523/onnx/vision_model_uint8.onnx \
    /models/clip-vit-b32-vision-u8.onnx

FROM node:24-alpine
WORKDIR /app
# Build identity is injected at image build time and baked into the image. These values are
# REGISTERED metadata, not independently verified proof; "unknown" is deliberately invalid for the
# parser in build-identity.ts and is treated as unavailable.
ARG D5_BUILD_GIT_SHA=unknown
ARG D5_BUILD_ID=unknown
ENV D5_BUILD_GIT_SHA=${D5_BUILD_GIT_SHA}
ENV D5_BUILD_ID=${D5_BUILD_ID}
# Image labels make the commit/build mapping inspectable without starting the application.
LABEL org.opencontainers.image.revision="${D5_BUILD_GIT_SHA}" \
      org.opencontainers.image.version="${D5_BUILD_ID}" \
      org.opencontainers.image.source="https://github.com/121nilsson/drone-intel-hub"
COPY --from=build /app/.output ./.output
# Read from disk at runtime, relative to the working directory: the migration runner applies
# /migrations at start, and the rule sandbox replays the checked-in git corpus.
COPY --from=build /app/migrations ./migrations
COPY --from=build /app/src/test/fixtures ./src/test/fixtures
# Docker's healthcheck (docker-compose.yml): restarts a server that stops answering.
COPY --from=build /app/scripts/healthcheck.mjs ./scripts/healthcheck.mjs
# The people filter runs its model in a process of its own, outside the server bundle, on the WASM
# build of ONNX Runtime: the native one does not load on Alpine. Two files of the package are enough.
COPY --from=build /app/scripts/people-filter-worker.mjs ./scripts/people-filter-worker.mjs
COPY --from=build /app/node_modules/onnxruntime-web/package.json ./node_modules/onnxruntime-web/package.json
COPY --from=build /app/node_modules/onnxruntime-web/dist/ort.wasm.bundle.min.mjs /app/node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm ./node_modules/onnxruntime-web/dist/
COPY --from=vision /models ./models
ENV PEOPLE_FILTER_MODEL=/app/models/clip-vit-b32-vision-u8.onnx
# What the Settings page shows as the version: the commit, and beside it the time the server notes
# at its first start (plugins/deployment.ts). Not a volume, so every deploy gets a new time.
COPY --from=build /app/deployment ./deployment
ENV DEPLOYMENT_DIR=/app/deployment
# Where stored images go; docker-compose mounts a named volume here.
RUN mkdir -p /app/media
ENV NODE_ENV=production PORT=3010
EXPOSE 3010
CMD ["node", ".output/server/index.mjs"]
