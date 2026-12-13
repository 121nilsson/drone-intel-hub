export declare const MISSES_TO_RESTART: number;
export declare const GRACE_MS: number;
export declare const TIMEOUT_MS: number;

export declare function decide(s: {
  answered: boolean;
  ok: boolean;
  misses: number;
  serverAgeMs: number | null;
}): { exitCode: 0 | 1; misses: number; kill: boolean };
