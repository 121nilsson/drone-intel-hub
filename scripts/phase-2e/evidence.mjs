import { randomUUID } from "node:crypto";
import { linkSync, openSync, writeFileSync, fsyncSync, closeSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { digest, sha, stopUnless, boundedFile } from "./isolation.mjs";

export const jsonLimit = 512 * 1024;
const extensions = new Set(["json", "tar", "log"]);

export function publishBytes(directory, bytes, extension) {
  stopUnless(
    Buffer.isBuffer(bytes) && bytes.length > 0 && extensions.has(extension),
    "invalid_artifact",
  );
  const hash = sha(bytes);
  const filename = hash.replace(":", "-") + "." + extension;
  const target = join(directory, filename);
  const temp = join(directory, "." + randomUUID() + ".tmp");
  const fd = openSync(temp, "wx", 0o600);
  try {
    try {
      writeFileSync(fd, bytes);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    linkSync(temp, target);
  } finally {
    unlinkSync(temp);
  }
  return { digest: hash, file: filename };
}

export const publishRecord = (directory, record) =>
  publishBytes(directory, Buffer.from(JSON.stringify(record, null, 2) + "\n"), "json");

export function readPin(directory, expected) {
  digest.parse(expected);
  const bytes = boundedFile(join(directory, expected.replace(":", "-") + ".json"), jsonLimit);
  stopUnless(sha(bytes) === expected, "input_pin_mismatch");
  return bytes;
}
