// Writes the commit an image is built from, for the Settings page. The Dockerfile runs it, so a plain
// `docker compose up -d --build` knows its commit without a build argument.
//
// It reads the last line of this checkout's reflog: the one file of .git that .dockerignore lets
// through. No git is needed in the image, and a commit on another branch does not change the build.
// Without a reflog (a git worktree, a source archive) the file is empty and the page says so.
//
//   node scripts/build-commit.mjs <output-file>

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * The commit HEAD moved to last. Pure.
 * @param {string} reflog
 * @returns {string} "" when there is none
 */
export function commitFromReflog(reflog) {
  const last = reflog.trimEnd().split("\n").at(-1) ?? "";
  return /^[0-9a-f]{40} ([0-9a-f]{40}) /.exec(last)?.[1] ?? "";
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let reflog = "";
  try {
    reflog = fs.readFileSync(".git/logs/HEAD", "utf8");
  } catch {
    console.warn("[build-commit] no .git/logs/HEAD; the Settings page will not know the commit");
  }
  const out = process.argv[2];
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, commitFromReflog(reflog));
}
