import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/**
 * The image mirror of scripts/backup/backup.sh, run by a real bash on a throwaway tree. It needs bash
 * 4 and GNU find, as in the container; where they are missing (a Mac) the tests are skipped.
 */
const WINDOWS = process.platform === "win32";
// Plain `bash` on Windows may be the one of WSL, which sees other paths.
const BASH = WINDOWS ? "C:\\Program Files\\Git\\bin\\bash.exe" : "bash";
const usable =
  spawnSync(BASH, ["-c", "declare -A a && find . -maxdepth 0 -printf '' && sha256sum </dev/null"])
    .status === 0;

const SCRIPT = resolve("scripts/backup/backup.sh").replaceAll("\\", "/");

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "mirror-"));
  mkdirSync(join(root, "volume"));
  mkdirSync(join(root, "backups", "media"), { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const write = (path: string, data: string | Buffer) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), data);
};
const read = (path: string) => readFileSync(join(root, path), "utf8");
const original = (name: string, data: string | Buffer) => write(`volume/${name}`, data);
const copy = (name: string, data: string | Buffer) => write(`backups/media/${name}`, data);
const copied = (name: string) => read(`backups/media/${name}`);
const inMirror = () =>
  readdirSync(join(root, "backups", "media"), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => e.name)
    .sort();
/** An image as the app stores it: in a folder by its first two digits, named by its SHA-256. */
const image = (data: string) => {
  const id = createHash("sha256").update(data).digest("hex");
  return `${id.slice(0, 2)}/${id}`;
};

/** Runs `then` with the script's functions loaded and `first` put in front, to replace a command. */
function bash(then: string, first = "") {
  const r = spawnSync(BASH, ["-c", `source "$1"\n${first}\n${then}`, "test", SCRIPT], {
    encoding: "utf8",
    env: {
      ...process.env,
      BACKUP_DIR: join(root, "backups").replaceAll("\\", "/"),
      MEDIA_SRC: join(root, "volume").replaceAll("\\", "/"),
    },
  });
  expect(r.status, r.stderr).toBe(0);
  return r.stdout;
}
/** The file a copy is written to first, whatever its name. */
const partials = () =>
  readdirSync(join(root, "backups")).filter((n) => n.startsWith(".media.partial"));
function mirror(first = "") {
  const out = bash(
    `mirror_media; printf '\\n=%s=%s=%s' "$MEDIA_FILES" "$MEDIA_BYTES" "$MEDIA_NOTE"`,
    first,
  );
  const [, files, bytes, note] = /\n=(\d*)=(\d*)=(.*)$/.exec(out)!;
  const number = (n: string | undefined) => (n ? Number(n) : undefined);
  return { files: number(files), bytes: number(bytes), note, copied: /(\d+) copied/.exec(out)![1] };
}
/** A disk that fills up half-way through a file. */
const FULL_DISK = `cp() { head -c 5 "\${@: -2:1}" > "\${@: -1}"; return 1; }`;

// Starting a bash takes most of a second on a busy Windows machine.
describe.skipIf(!usable)("the image mirror of the nightly backup", { timeout: 60_000 }, () => {
  it("copies what is new once, and counts the files and their bytes", () => {
    original("aa/one", "0123456789");
    original("bb/two", "01234");
    original("bb/half.123.tmp", "not finished by the app");
    expect(mirror()).toEqual({ files: 2, bytes: 15, note: "", copied: "2" });
    expect(copied("aa/one")).toBe("0123456789");
    expect(mirror()).toEqual({ files: 2, bytes: 15, note: "", copied: "0" });
    expect(inMirror()).toEqual(["one", "two"]);
  });

  it("makes a broken copy again", () => {
    const whole = "an image of some length";
    original(image(whole), whole);
    copy(image(whole), "an image");
    expect(mirror()).toMatchObject({ files: 1, bytes: whole.length, note: "", copied: "1" });
    expect(copied(image(whole))).toBe(whole);
  });

  it("leaves no half image when a copy fails, says so, and copies it in the next run", () => {
    original("aa/one", "0123456789");
    const r = mirror(FULL_DISK);
    expect(r).toMatchObject({ files: 0, copied: "0" });
    expect(r.note).toBe("images: 1 could not be copied (tried again in the next run)");
    expect(inMirror()).toEqual([]);
    expect(readdirSync(join(root, "backups"))).toEqual(["media"]);
    expect(mirror()).toMatchObject({ files: 1, note: "", copied: "1" });
    expect(copied("aa/one")).toBe("0123456789");
  });

  it("removes what a stopped run left hours ago, not what another run is writing", () => {
    original("aa/one", "0123456789");
    write("backups/.media.partial.host.1.1", "012");
    // As `cp -p` leaves it: written now, with the date of an old image.
    const old = new Date("2026-01-01T00:00:00Z");
    utimesSync(join(root, "backups/.media.partial.host.1.1"), old, old);
    expect(mirror()).toMatchObject({ files: 1, bytes: 10 });
    expect(partials()).toEqual([".media.partial.host.1.1"]);
    // A file's change time cannot be set back, so the script is given a shorter patience.
    mirror(`find() { command find "\${@/#+360/-360}"; }`);
    expect(partials()).toEqual([]);
  });

  it("gives each of two runs that meet whole images", () => {
    const names = ["one", "two", "three"];
    for (const n of names) original(`aa/${n}`, `the bytes of ${n}`);
    // Another run comes and goes between this one's copy and its rename.
    const r = mirror(`cp() {
      command cp "$@" || return 1
      [ -n "\${NESTED:-}" ] || NESTED=1 "$BASH" -c 'source "$1"; mirror_media' other "${SCRIPT}" >/dev/null
    }`);
    expect(r).toMatchObject({ files: 3, note: "" });
    for (const n of names) expect(copied(`aa/${n}`)).toBe(`the bytes of ${n}`);
    expect(partials()).toEqual([]);
  });

  it.each(["", "cut off"])("keeps the good copy when the original broke (%j)", (broken) => {
    const whole = "an image of some length";
    original(image(whole), broken);
    original(`${image(whole)}.thumb`, "");
    copy(image(whole), whole);
    copy(`${image(whole)}.thumb`, "small");
    const r = mirror();
    expect(r.note).toBe("images: 2 damaged in the media volume (the copy was left as it is)");
    expect(copied(image(whole))).toBe(whole);
    expect(copied(`${image(whole)}.thumb`)).toBe("small");
  });

  it("keeps the copy it has when the original cannot be read", () => {
    original("aa/one", "0123456789");
    copy("aa/one", "01234567");
    expect(mirror(FULL_DISK).note).toContain("1 could not be copied");
    expect(copied("aa/one")).toBe("01234567");
  });

  it("takes nothing out of the mirror when the media volume was only read in part", () => {
    for (const n of ["one", "two"]) original(`aa/${n}`, n);
    for (const n of ["one", "two", "three"]) copy(`aa/${n}`, n);
    // `find` prints what it could read and ends with an error.
    const r = mirror(`find() { command find "$@"; [ "\${PWD##*/}" != volume ]; }`);
    expect(r).toMatchObject({
      files: 3,
      note: "images: the media volume could not be read in full",
    });
    expect(inMirror()).toEqual(["one", "three", "two"]);
  });

  it("keeps a good copy that the listing of the mirror missed, and gives no count", () => {
    const whole = "an image of some length";
    original(image(whole), "cut off");
    copy(image(whole), whole);
    const r = mirror(`find() { [ "\${PWD##*/}" != media ] && command find "$@"; }`);
    expect(copied(image(whole))).toBe(whole);
    expect(r).toMatchObject({ files: undefined, bytes: undefined });
    expect(r.note).toContain("the mirror could not be read in full");
  });

  it("moves an image the app deleted aside, but nothing when most are gone", () => {
    for (const n of ["one", "two", "three"]) copy(`aa/${n}`, n);
    for (const n of ["one", "two"]) original(`aa/${n}`, n);
    expect(mirror()).toMatchObject({ files: 2, bytes: 6, note: "" });
    const day = new Date().toISOString().slice(0, 10).replaceAll("-", "");
    expect(read(`backups/media-removed/${day}/aa/three`)).toBe("three");

    rmSync(join(root, "volume", "aa"), { recursive: true });
    expect(mirror()).toMatchObject({ files: 2, note: "" });
    expect(inMirror()).toEqual(["one", "two"]);
  });

  it("takes any file name", () => {
    const names = [
      "a b",
      " lead",
      "-n",
      "@",
      "]",
      "$(touch HIT)",
      "`x`",
      "å",
      "a'b",
      "[z]",
      "trail;",
    ];
    if (!WINDOWS) names.push("new\nline", 'quo"te', "back\\slash", "*", "end ");
    for (const n of names) original(`dir ]/${n}`, n);
    copy("dir ]/[gone] $x", "deleted in the app");
    expect(mirror()).toMatchObject({ files: names.length, note: "", copied: `${names.length}` });
    for (const n of names) expect(copied(`dir ]/${n}`)).toBe(n);
    expect(mirror().copied).toBe("0");
    expect(existsSync("HIT")).toBe(false);
  });

  it("puts failed copies in the run's detail", () => {
    original("aa/one", "0123456789");
    // The database's tools, answering as for one table with one row that restored.
    const stubs = `has_runs_table() { return 1; }
      count_tables() { : >"$2"; echo "1 1"; }
      pg_dump() { : >"$3"; }
      dropdb() { :; }; createdb() { :; }; pg_restore() { :; }
      record_finish() { echo "STATUS=$1 DETAIL=$2"; }`;
    const detail = (first: string) =>
      /STATUS=(.*)/.exec(bash("run_backup manual || true", `${first}\n${stubs}`))![1];
    const fine = "ok DETAIL=restored 1 of 1 tables, 1 rows (1 counted before the dump)";
    expect(detail(FULL_DISK)).toBe(
      `${fine}; images: 1 could not be copied (tried again in the next run)`,
    );
    expect(detail("")).toBe(fine);
  });

  it("asks for both the error and the detail of a run when it lists them", () => {
    // There is no database here, so psql prints the question: this reads the query, not its answer.
    const psql = `psql() { case "$*" in *to_regclass*) echo t ;; *) echo "\${!#}" ;; esac; }`;
    const r = spawnSync(
      BASH,
      ["-c", `${psql}; export -f psql; "$BASH" "$1" list`, "test", SCRIPT],
      { encoding: "utf8", env: { ...process.env, BACKUP_DIR: root.replaceAll("\\", "/") } },
    );
    expect(r.stdout).toContain("from backup_runs");
    expect(r.stdout).toContain("concat_ws('; ', error, detail)");
  });
});
