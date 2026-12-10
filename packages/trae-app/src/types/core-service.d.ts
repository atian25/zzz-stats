/**
 * `@atian25/zzz-stats-core-service` 的类型声明（手写，只覆盖 App 用到的入口）。
 *
 * 为什么手写：那个包已经发布到 npm（0.1.3），但**没带类型**（包里只有 `index.mjs`）。
 * 直接 `import` 会 TS7016（隐式 any）。等它发布带 `index.d.mts` 的版本，删掉这个文件即可。
 *
 * 字段与 `packages/core-service/index.mjs` 保持同步——尤其是 `RunState.avatar`，
 * 少一个字段不会报错，只会让页面安静地丢掉头像（漏过一次）。
 */
declare module '@atian25/zzz-stats-core-service' {
  export interface RunState {
    runId: string;
    startedAt: number;
    finished: boolean;
    finishedAt: number | null;
    hasReport: boolean;
    cancelled: string | null;
    error: string | null;
    uid: string | null;
    nickname: string | null;
    /** 米游社账号头像（米哈游 CDN 的 https 地址）；拿不到就是 null。 */
    avatar: string | null;
    stages: string[];
  }

  export interface RunEvent {
    seq: number;
    type: 'stage' | 'log' | 'qr' | 'account' | 'done' | 'error' | 'cancelled';
    data: Record<string, unknown>;
  }

  export interface RunService {
    start(options?: { sessionId?: string | null }): Promise<
      | { ok: true; runId: string; live: number }
      | { ok: false; code: string; live: number; max: number; message: string }
    >;
    state(runId: string): Promise<RunState | null>;
    events(runId: string): Promise<RunEvent[] | null>;
    files(runId: string): Promise<Map<string, unknown> | null>;
    has(runId: string): boolean;
    cancel(runId: string, reason?: string): Promise<boolean>;
    cancelAll(reason?: string): Promise<void>;
    reap(): Promise<void>;
    liveCount(): number;
    dispose(): Promise<void>;
  }

  export function createRunService(options: {
    sdk: { login: (...args: any[]) => Promise<any>; collect: (...args: any[]) => Promise<any> };
    sessions?: unknown;
    maxRuns?: number;
    ttlMs?: number;
    channel?: 'node' | 'browser';
    validate?: ((files: Map<string, unknown>) => { fatal?: string[]; note?: string }) | null;
    logger?: Console;
    now?: () => number;
  }): RunService;

  export function createSessionStore(options?: { ttlMs?: number; max?: number }): unknown;

  export function redact(raw: unknown): string;
}
