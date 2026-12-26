import { fork, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

/**
 * Runs the people filter's image model in a process of its own (scripts/people-filter-worker.mjs,
 * which says why). This side starts it, hands it one picture at a time and ends it. Nothing here
 * decides how fast to go: the caller reads what was spent (`cpuMs`) and pauses.
 */

export interface VectorModel {
  readonly loadMs: number;
  /** The model's numbers for a square of RGB pixels, and how long the model took. */
  vectorOf(rgb: Uint8Array): Promise<{ vector: Float32Array; ms: number }>;
  /** Processor time the process has used, starting and loading included, and its largest size. */
  usage(): { cpuMs: number; memory: number };
  /** False once the process has ended or was ended for not answering: open another. */
  alive(): boolean;
  close(): void;
}

const WORKER = join("scripts", "people-filter-worker.mjs");
/** A slow machine needs seconds to load the model and well under one for a picture. */
const LOAD_TIMEOUT_MS = 120_000;
const PICTURE_TIMEOUT_MS = 30_000;

const modelPath = () => process.env["PEOPLE_FILTER_MODEL"]?.trim() ?? "";

/** Why the model cannot run here, or undefined when it can. */
export function vectorModelProblem(): string | undefined {
  if (opener !== openProcess) return undefined;
  const path = modelPath();
  if (!path)
    return "no image model here: PEOPLE_FILTER_MODEL is not set (the Docker image has one)";
  if (!existsSync(path)) return `the image model is not at ${path}`;
  return undefined;
}

const DEFAULT_CPU_PERCENT = 25;
/** The share of one processor core the filter may use while it works. */
export function filterCpuPercent(): number {
  const n = Number(process.env["PEOPLE_FILTER_CPU_PERCENT"]);
  return Number.isFinite(n) && n >= 5 && n <= 100 ? Math.round(n) : DEFAULT_CPU_PERCENT;
}

interface Answer {
  id: number;
  ok: boolean;
  error?: string;
  vector?: Float32Array;
  ms: number;
  cpuMs: number;
  memory: number;
}

let asked = 0;

/**
 * One question to the process. An answer names its question: one that comes after its time was up
 * must never be taken for the next picture's. A process that does not answer in time is ended.
 */
export function ask(
  child: Pick<ChildProcess, "on" | "off" | "send" | "kill">,
  message: object,
  timeoutMs: number,
): Promise<Answer> {
  const id = ++asked;
  return new Promise((resolve, reject) => {
    const done = (then: () => void) => {
      clearTimeout(timer);
      child.off("message", onMessage);
      child.off("exit", onExit);
      child.off("error", onError);
      then();
    };
    const onMessage = (m: unknown) => {
      if ((m as Answer).id === id) done(() => resolve(m as Answer));
    };
    const onExit = (code: number | null, signal: string | null) =>
      done(() => reject(new Error(`the model's process ended (${signal ?? `code ${code}`})`)));
    const onError = (e: Error) => done(() => reject(e));
    const timer = setTimeout(
      () =>
        done(() => {
          child.kill("SIGKILL");
          reject(new Error(`the model gave no answer in ${timeoutMs / 1000} s`));
        }),
      timeoutMs,
    );
    child.on("message", onMessage);
    child.on("exit", onExit);
    child.on("error", onError);
    child.send({ ...message, id }, (e) => e && onError(e));
  });
}

async function openProcess(): Promise<VectorModel> {
  // None of the server's environment: the process needs no key and no address.
  const { PATH, SystemRoot } = process.env;
  const child = fork(join(process.cwd(), WORKER), [], {
    env: { ...(PATH ? { PATH } : {}), ...(SystemRoot ? { SystemRoot } : {}) } as NodeJS.ProcessEnv,
    execArgv: [],
    serialization: "advanced",
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
  // Outside a question an error or an exit is noticed by the next one.
  child.on("error", () => {});
  let used = { cpuMs: 0, memory: 0 };
  const alive = () => child.connected && !child.killed;
  const answer = async (message: object, timeoutMs: number) => {
    if (!alive()) throw new Error("the model's process is gone");
    const a = await ask(child, message, timeoutMs);
    if (!a.ok) throw new Error(a.error ?? "the model failed");
    used = { cpuMs: a.cpuMs, memory: Math.max(used.memory, a.memory) };
    return a;
  };
  try {
    const { ms } = await answer({ type: "load", model: modelPath() }, LOAD_TIMEOUT_MS);
    return {
      loadMs: ms,
      async vectorOf(rgb) {
        const a = await answer({ type: "picture", rgb }, PICTURE_TIMEOUT_MS);
        return { vector: a.vector!, ms: a.ms };
      },
      usage: () => used,
      alive,
      close: () => void child.kill("SIGKILL"),
    };
  } catch (e) {
    child.kill("SIGKILL");
    throw e;
  }
}

let opener: () => Promise<VectorModel> = openProcess;

export const openVectorModel = () => opener();

/** Test seam: replace the process; pass null to restore it. */
export function setVectorModel(open: (() => Promise<VectorModel>) | null): void {
  opener = open ?? openProcess;
}
