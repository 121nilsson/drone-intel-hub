FROM node:22-alpine AS build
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

FROM node:22-alpine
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
# Where stored images go; docker-compose mounts a named volume here.
RUN mkdir -p /app/media
ENV NODE_ENV=production PORT=3010
EXPOSE 3010
CMD ["node", ".output/server/index.mjs"]
