/**
 * 手写的类型声明，只覆盖 App 用到的几个入口。
 *
 * 实现在 `core-service.mjs`，是从仓库根 `packages/core-service/index.mjs`
 * 原样复制来的（运行时内核，宿主无关）。复制而不是依赖包：那个包没有发布到 npm，
 * 而云端部署只能使用 registry 上的依赖。
 */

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

export declare function createRunService(options: {
  sdk: { login: (...args: any[]) => Promise<any>; collect: (...args: any[]) => Promise<any> };
  sessions?: unknown;
  maxRuns?: number;
  ttlMs?: number;
  channel?: 'node' | 'browser';
  validate?: ((files: Map<string, unknown>) => { fatal?: string[]; note?: string }) | null;
  logger?: Console;
  now?: () => number;
}): RunService;

export declare function createSessionStore(options?: { ttlMs?: number; max?: number }): unknown;

export declare function redact(raw: unknown): string;
