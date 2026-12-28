/**
 * Reproducible local image build with declared Git/build identity.
 *
 * The Docker build context holds no more of .git than the reflog, and none of it in a git worktree,
 * so the identity is computed on the host from the exact checkout being built and passed as build args. The build id is derived from the commit and its
 * tree, so the same code always yields the same id. These values are REGISTERED metadata, not
 * independently verified provenance.
 *
 *   node scripts/build-image.mjs [image-tag]
 *
 * Default tag: drone-intel-hub:local
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const sha = git("rev-parse", "HEAD");
const tree = git("rev-parse", "HEAD^{tree}");

if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`unexpected git SHA: ${sha}`);
if (!/^[0-9a-f]{40}$/.test(tree)) throw new Error(`unexpected git tree: ${tree}`);

const buildId = createHash("sha256").update(`${sha}:${tree}`).digest("hex").slice(0, 32);
const tag = process.argv[2] || "drone-intel-hub:local";

execFileSync(
  "docker",
  [
    "build",
    "--build-arg",
    `D5_BUILD_GIT_SHA=${sha}`,
    "--build-arg",
    `D5_BUILD_ID=${buildId}`,
    "--tag",
    tag,
    ".",
  ],
  { stdio: "inherit" },
);

process.stdout.write(`image=${tag} git_sha=${sha} git_tree=${tree} build_id=${buildId}\n`);
