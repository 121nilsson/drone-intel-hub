/**
 * Release image build from a clean, detached Git worktree.
 *
 * The six historical untracked Phase 3.2 artifacts must stay in the main checkout and are not
 * copied into a release image. Building from a fresh worktree makes the declared Git identity
 * describe exactly the tracked source Docker receives. This is a declared identity, not an
 * independently verified build record, and not a claim of bitwise reproducible images.
 *
 *   node scripts/release-image.mjs [image-tag]
 *
 * Default tag: drone-intel-hub:release
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tag = process.argv[2] || "drone-intel-hub:release";
const root = process.cwd();
const worktree = mkdtempSync(join(tmpdir(), "d5-release-"));

const run = (args, cwd = root) =>
  execFileSync(args[0], args.slice(1), { cwd, encoding: "utf8" }).trim();

try {
  run(["git", "worktree", "add", "--detach", worktree, "HEAD"]);
  const status = run(["git", "status", "--porcelain"], worktree);
  if (status.length > 0) throw new Error("release worktree is not clean");

  const sha = run(["git", "rev-parse", "HEAD"], worktree);
  const tree = run(["git", "rev-parse", "HEAD^{tree}"], worktree);
  if (!/^[0-9a-f]{40}$/.test(sha) || !/^[0-9a-f]{40}$/.test(tree)) {
    throw new Error("unexpected Git identity in release worktree");
  }
  const buildId = createHash("sha256").update(`${sha}:${tree}`).digest("hex").slice(0, 32);

  run([
    "docker",
    "build",
    "--build-arg",
    `D5_BUILD_GIT_SHA=${sha}`,
    "--build-arg",
    `D5_BUILD_ID=${buildId}`,
    "--tag",
    tag,
    worktree,
  ]);
  const imageId = run(["docker", "image", "inspect", tag, "--format", "{{.Id}}"]);
  let digest = "";
  try {
    digest = run(["docker", "image", "inspect", tag, "--format", "{{index .RepoDigests 0}}"]);
  } catch {
    digest = "(local image, no registry digest)";
  }

  process.stdout.write(
    `tag=${tag}\nimage_id=${imageId}\nimage_digest=${digest}\n` +
      `source_commit=${sha}\ngit_tree=${tree}\nbuild_id=${buildId}\n`,
  );
} finally {
  try {
    run(["git", "worktree", "remove", "--force", worktree]);
  } catch {
    // Leave a self-created temp worktree rather than deleting anything unexpected.
    process.stderr.write(`warning: could not remove release worktree ${worktree}\n`);
  }
  rmSync(worktree, { recursive: true, force: true });
}
