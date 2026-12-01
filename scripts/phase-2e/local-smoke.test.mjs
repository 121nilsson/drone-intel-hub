import assert from "node:assert/strict";
import { test } from "node:test";
import { checkTarget } from "./local-smoke.mjs";

const approved = ["--context", "desktop-linux"];

test("requires an explicit selection of the approved Docker Desktop context", () => {
  assert.doesNotThrow(() => checkTarget(approved, {}));
  for (const args of [[], ["--context", "default"], [...approved, "--host", "elsewhere"]]) {
    assert.throws(() => checkTarget(args, {}), /explicit_desktop_linux_context_required/);
  }
});

test("rejects remote and unexpected local Docker endpoints", () => {
  for (const endpoint of [
    "ssh://example.invalid",
    "tcp://127.0.0.1:2376",
    "npipe:////./pipe/docker_engine",
  ]) {
    assert.throws(() => checkTarget(approved, {}, endpoint), /unexpected_docker_endpoint/);
  }
});

test("rejects ambient Docker, database, and capture overrides", () => {
  for (const key of [
    "DOCKER_HOST",
    "docker_context",
    "COMPOSE_PROJECT_NAME",
    "BUILDX_BUILDER",
    "DATABASE_URL",
    "PGSERVICE",
    "POSTGRES_PASSWORD",
    "DISPATCH_CAPTURE",
  ]) {
    assert.throws(
      () => checkTarget(approved, { [key]: "set" }),
      /ambient_docker_or_database_override/,
    );
  }
});
