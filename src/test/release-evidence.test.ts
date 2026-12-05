import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  rmdirSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { test, expect, vi } from "vitest";
// @ts-expect-error The release CLI is native Node ESM outside the app's TypeScript project.
import { buildWithEvidence, readBuildObservation } from "../../scripts/lib/release-evidence.mjs";

// These tests spawn Git on Windows in addition to running the fake Docker commands.
vi.setConfig({ testTimeout: 30_000 });

function fixtureGitExecutable() {
  if (process.platform !== "win32") return "git";

  // The Git for Windows launcher adds a process startup cost to every call.
  // Resolve its native executable once so real Git operations fit the fixture's timeout.
  const execPath = execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim();
  const libexec = dirname(execPath);
  if (basename(execPath) !== "git-core" || basename(libexec) !== "libexec") return "git";
  const nativeGit = resolve(libexec, "..", "bin", "git.exe");
  return existsSync(nativeGit) ? nativeGit : "git";
}

const fixtureGit = fixtureGitExecutable();
const sha256 = (bytes: Buffer) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
const iid = `sha256:${"a".repeat(64)}`;
const otherId = `sha256:${"b".repeat(64)}`;
const marker = Buffer.from([0, 255, 13, 10, 222, 0]);
const origin = "https://example.test/owner/release.git";
const fixture = test.extend<{
  repo: string;
  directory: string;
  git: (...args: string[]) => Buffer;
}>({
  repo: async ({ task: _task }, provide) => {
    const repo = mkdtempSync(join(tmpdir(), "release-source-test-"));
    const git = (...args: string[]) =>
      execFileSync(fixtureGit, ["-c", "core.autocrlf=false", ...args], { cwd: repo });
    function commit() {
      git("add", "--all");
      git(
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=fixture@example.test",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "--quiet",
        "-m",
        "fixture",
      );
    }
    try {
      git("init", "--quiet");
      git("remote", "add", "origin", origin);
      writeFileSync(join(repo, "Dockerfile"), "FROM scratch\n");
      writeFileSync(join(repo, "payload.bin"), marker);
      writeFileSync(join(repo, ".dockerignore"), "ignored.txt\n");
      writeFileSync(join(repo, ".env"), "tracked-secret-marker");
      writeFileSync(join(repo, ".env.example"), "example-dotenv-marker");
      mkdirSync(join(repo, "nested"));
      writeFileSync(join(repo, "nested", ".env.production"), "nested-secret-marker");
      writeFileSync(join(repo, "ignored.txt"), "docker-ignore-marker");
      commit();
      appendFileSync(join(repo, "payload.bin"), "dirty-payload-marker");
      writeFileSync(join(repo, "untracked.txt"), "untracked-marker");
      await provide(repo);
    } finally {
      // A test-owned repository, including its Git metadata, lives under the test temporary root.
      rmSync(repo, { recursive: true, force: true });
    }
  },
  directory: async ({ task: _task }, provide) => {
    const directory = mkdtempSync(join(tmpdir(), "release-output-test-"));
    try {
      await provide(directory);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  },
  git: async ({ repo }, provide) => {
    await provide((...args) =>
      execFileSync(fixtureGit, ["-c", "core.autocrlf=false", ...args], { cwd: repo }),
    );
  },
});

type BuildBehavior = {
  image?: string;
  omitIid?: boolean;
  inspectId?: string;
  label?: string;
  driver?: string;
  buildFailure?: boolean;
  inspectFailure?: boolean;
  afterBuild?: () => void;
};

function fakeDocker(behavior: BuildBehavior = {}) {
  let archive: Buffer | undefined;
  let iidPath: string | undefined;
  let labels: string[] = [];
  const inspected: string[] = [];
  const initialImage = behavior.image ?? iid;
  function run(
    name: string,
    args: string[],
    options: { cwd: string; env: NodeJS.ProcessEnv; input?: Buffer },
  ) {
    if (name === "git") return execFileSync(fixtureGit, args, options);
    const actual = args[0] === "--context" ? args.slice(2) : args;
    const [group, action] = actual;
    let output: string;
    if (group === "context" && action === "show") output = "local";
    else if (group === "context" && action === "inspect") output = "unix:///var/run/docker.sock";
    else if (group === "info") output = "fixture-engine-identity";
    else if (group === "version") output = "29.9.2 29.9.2";
    else if (group === "buildx" && action === "inspect") {
      output = `Driver: ${behavior.driver ?? "docker"}\nEndpoint: local`;
    } else if (group === "buildx" && action === "version")
      output = "github.com/docker/buildx v0.38.1 test";
    else if (group === "buildx" && action === "build") {
      expect(actual.at(-1)).toBe("-");
      expect(args.slice(0, 2)).toEqual(["--context", "local"]);
      expect(options.input).toBeInstanceOf(Buffer);
      archive = Buffer.from(options.input!);
      iidPath = actual[actual.indexOf("--iidfile") + 1]!;
      labels = actual.filter((arg) => arg.startsWith("D5_BUILD_")).map((arg) => arg.split("=")[1]!);
      if (!behavior.omitIid) writeFileSync(iidPath, initialImage);
      if (behavior.buildFailure) throw new Error("fixture build failed");
      behavior.afterBuild?.();
      output = "";
    } else if (group === "image" && action === "inspect") {
      inspected.push(actual[2]!);
      expect(actual[2]).toBe(initialImage);
      if (behavior.inspectFailure) throw new Error("fixture inspect failed");
      output = JSON.stringify([
        behavior.inspectId ?? initialImage,
        "linux",
        "amd64",
        behavior.label ?? labels[0],
        labels[1],
      ]);
    } else throw new Error(`unexpected Docker command: ${args.join(" ")}`);
    return Buffer.from(output);
  }
  return { run, inspected, archive: () => archive!, iidPath: () => iidPath! };
}

fixture(
  "hashes the bytes sent to the builder and inspects the IID even after retagging",
  ({ repo, directory, git }) => {
    let tagTarget = iid;
    const fake = fakeDocker({
      afterBuild: () => {
        tagTarget = otherId;
      },
    });
    const { observation, path } = buildWithEvidence(
      { cwd: repo, tag: "test:latest", directory },
      fake.run,
    );
    const archive = fake.archive();
    expect(tagTarget).toBe(otherId);
    expect(fake.inspected).toEqual([iid]);
    expect(observation.source).toEqual({
      repository: origin,
      commit: git("rev-parse", "HEAD").toString().trim(),
      tree: git("rev-parse", "HEAD^{tree}").toString().trim(),
    });
    expect(observation.context).toEqual({
      kind: "git_archive_tar_stdin",
      digest: sha256(archive),
      byteLength: archive.length,
      dockerignoreDigest: sha256(readFileSync(join(repo, ".dockerignore"))),
    });
    expect(archive.includes(marker)).toBe(true);
    expect(archive.includes("example-dotenv-marker")).toBe(true);
    for (const absent of [
      "docker-ignore-marker",
      "tracked-secret-marker",
      "nested-secret-marker",
      "dirty-payload-marker",
      "untracked-marker",
    ]) {
      expect(archive.includes(absent)).toBe(false);
    }
    expect(observation.result).toEqual({ kind: "docker_build_iid", id: iid });
    expect(observation.artifact).toEqual({
      kind: "docker_engine_image_id",
      id: iid,
      platform: "linux/amd64",
    });
    expect(observation.registryManifest.state).toBe("unavailable");
    expect(observation.authority).toBe("operator_observation");
    expect(JSON.stringify(observation)).not.toContain("tracked-secret-marker");
    expect(existsSync(dirname(fake.iidPath()))).toBe(false);
    const digest = sha256(readFileSync(path));
    expect(basename(path)).toBe(`${digest.replace(":", "-")}.json`);
    expect(readBuildObservation(path, digest)).toEqual(observation);
    appendFileSync(path, " ");
    expect(() => readBuildObservation(path, digest)).toThrow("digest mismatch");
  },
);

fixture(
  "keeps both records when same-commit builds overlap and return different image IDs",
  ({ repo, directory }) => {
    const options = { cwd: repo, tag: "test:latest", directory };
    const second = fakeDocker({ image: otherId });
    let inner: ReturnType<typeof buildWithEvidence>;
    const first = fakeDocker({
      afterBuild: () => {
        inner = buildWithEvidence(options, second.run);
      },
    });
    const outer = buildWithEvidence(options, first.run);
    expect(outer.observation.buildId).toBe(inner!.observation.buildId);
    expect(outer.observation.artifact.id).not.toBe(inner!.observation.artifact.id);
    expect(first.iidPath()).not.toBe(second.iidPath());
    expect(readdirSync(directory).sort()).toEqual(
      [basename(inner!.path), basename(outer.path)].sort(),
    );
  },
);

fixture.for<[string, BuildBehavior, string]>([
  ["a failed build", { buildFailure: true }, "fixture build failed"],
  ["a missing IID", { omitIid: true }, "evidence failed"],
  ["a malformed IID", { image: "invalid" }, "malformed Docker IID"],
  ["an ambiguous IID mapping", { inspectId: otherId }, "exact engine-local image ID"],
  ["a failed inspect", { inspectFailure: true }, "fixture inspect failed"],
  ["a label mismatch", { label: "other-commit" }, "image labels disagree"],
  ["a compound revision label", { label: "other-commit with spaces" }, "image labels disagree"],
  ["an unsupported builder", { driver: "remote" }, "single-node Docker driver"],
])("publishes no success evidence for %s", ([_name, behavior, error], { repo, directory }) => {
  const fake = fakeDocker(behavior);
  expect(() => buildWithEvidence({ cwd: repo, tag: "test:latest", directory }, fake.run)).toThrow(
    error,
  );
  expect(readdirSync(directory)).toEqual([]);
  if (fake.iidPath()) expect(existsSync(dirname(fake.iidPath()))).toBe(false);
});

fixture(
  "reports a completed build distinctly when evidence publication fails",
  ({ repo, directory }) => {
    const fake = fakeDocker({ afterBuild: () => rmdirSync(directory) });
    expect(() => buildWithEvidence({ cwd: repo, tag: "test:latest", directory }, fake.run)).toThrow(
      "Docker build succeeded but evidence failed",
    );
    expect(existsSync(directory)).toBe(false);
    expect(existsSync(dirname(fake.iidPath()))).toBe(false);
  },
);

fixture("removes a partially written record without publishing it", ({ repo, directory }) => {
  const fake = fakeDocker();
  const interruptedWrite = (fd: number) => {
    writeSync(fd, '{"schemaVersion":');
    throw new Error("fixture storage stopped mid-write");
  };
  expect(() =>
    buildWithEvidence({ cwd: repo, tag: "test:latest", directory }, fake.run, interruptedWrite),
  ).toThrow("Docker build succeeded but evidence failed: fixture storage stopped mid-write");
  expect(readdirSync(directory)).toEqual([]);
});

fixture(
  "rejects local Git attributes and destinations within the checkout",
  ({ repo, directory }) => {
    const fake = fakeDocker();
    const options = { cwd: repo, tag: "test:latest", directory };
    expect(() => buildWithEvidence({ ...options, directory: repo }, fake.run)).toThrow(
      "outside the checkout",
    );
    writeFileSync(join(repo, ".git", "info", "attributes"), "payload.bin export-ignore\n");
    expect(() => buildWithEvidence(options, fake.run)).toThrow("info/attributes");
    expect(fake.iidPath()).toBeUndefined();
  },
);

fixture(
  "rejects tracked export transformations before submitting a context",
  ({ repo, directory, git }) => {
    writeFileSync(join(repo, ".gitattributes"), "payload.bin export-ignore\n");
    git("add", ".gitattributes");
    git(
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.test",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "--quiet",
      "-m",
      "attributes fixture",
    );
    const fake = fakeDocker();
    expect(() => buildWithEvidence({ cwd: repo, tag: "test:latest", directory }, fake.run)).toThrow(
      "tracked Git attributes",
    );
    expect(fake.iidPath()).toBeUndefined();
  },
);

test.for([[], ["probe:fixed"]])("leaves legacy invocation and output compatible for %j", (args) => {
  const script = `
    import childProcess from "node:child_process";
    import { syncBuiltinESMExports } from "node:module";
    let built = false;
    const tag = process.argv[1] || "drone-intel-hub:release";
    childProcess.execFileSync = (name, args) => {
      if (name === "git") {
        if (args[0] !== "rev-parse") return "";
        return args[1] === "HEAD" ? "a".repeat(40) : "b".repeat(40);
      }
      if (args[0] === "build") {
        if (!args.includes(tag) || args.includes("--iidfile") || args.at(-1) === "-") throw Error("legacy build changed");
        built = true;
        return "";
      }
      if (!built || args[2] !== tag) throw Error("legacy inspect changed");
      if (args.at(-1) === "{{.Id}}") return "legacy-id";
      throw Error("no registry digest");
    };
    syncBuiltinESMExports();
    process.argv.splice(1, 0, "release-image.mjs");
    await import("./scripts/release-image.mjs");
  `;
  const output = execFileSync(
    process.execPath,
    ["--input-type=module", "-e", script, "--", ...args],
    { encoding: "utf8" },
  );
  expect(output.split("\n")).toEqual([
    `tag=${args[0] ?? "drone-intel-hub:release"}`,
    "image_id=legacy-id",
    "image_digest=(local image, no registry digest)",
    `source_commit=${"a".repeat(40)}`,
    `git_tree=${"b".repeat(40)}`,
    `build_id=${sha256(Buffer.from(`${"a".repeat(40)}:${"b".repeat(40)}`)).slice(7, 39)}`,
    "",
  ]);
});
