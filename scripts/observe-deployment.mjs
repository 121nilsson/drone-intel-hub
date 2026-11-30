#!/usr/bin/env node
import { basename } from "node:path";
import { observeDeployment } from "./lib/docker-observation.mjs";

const usage = `Usage: node scripts/observe-deployment.mjs --project <name> --service <name>
  --evidence-dir <absolute-directory> [--intended-image-id sha256:<hex>]
  [--build-evidence <file> --build-digest sha256:<hex>] [--runtime-profile drone-intel-hub]
`;
const flags = new Set([
  "--project",
  "--service",
  "--evidence-dir",
  "--intended-image-id",
  "--build-evidence",
  "--build-digest",
  "--runtime-profile",
]);

function parse(args) {
  const values = new Map();
  for (let index = 0; index < args.length; index += 2) {
    const [flag, value] = [args[index], args[index + 1]];
    if (!flags.has(flag) || values.has(flag) || !value || value.startsWith("--")) return null;
    values.set(flag, value);
  }
  if (
    !["--project", "--service", "--evidence-dir"].every((flag) => values.has(flag)) ||
    values.has("--build-evidence") !== values.has("--build-digest")
  )
    return null;
  return {
    project: values.get("--project"),
    service: values.get("--service"),
    directory: values.get("--evidence-dir"),
    intendedImageId: values.get("--intended-image-id"),
    profile: values.get("--runtime-profile"),
    build: values.has("--build-evidence")
      ? { path: values.get("--build-evidence"), digest: values.get("--build-digest") }
      : undefined,
  };
}

const args = process.argv.slice(2);
const options = parse(args);
if (args.length === 1 && args[0] === "--help") {
  process.stdout.write(usage);
} else if (!options) {
  process.stderr.write(usage);
  process.exitCode = 1;
} else {
  try {
    const { observation, path, complete } = observeDeployment(options);
    const executionCount = observation.containers.filter((container) => container.execution).length;
    const digest = basename(path, ".json").replace("sha256-", "sha256:");
    process.stdout.write(
      `observation_id=${observation.observationId}\nevidence=${path}\nevidence_digest=${digest}\n` +
        `discovery=${observation.discovery.state}\nexecutions=${executionCount}\n`,
    );
    process.exitCode = complete ? 0 : 2;
  } catch {
    // Filesystem errors can include private paths. Docker stderr can include arbitrary text.
    process.stderr.write(
      "Unable to publish observation. Check the options and evidence directory.\n",
    );
    process.exitCode = 1;
  }
}
