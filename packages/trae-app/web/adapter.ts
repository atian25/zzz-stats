/**
 * 页面侧的采集适配器：直接把报表包的 `LoginAdapter` 契约接到 Node 服务的 `/zzz/*` 接口。
 *
 * 宿主内的 iframe 与浏览器打开的页面走的是**同一份实现、同一套接口**：
 * 这个 App 本来就是一个 Node 服务，宿主只是多了一个 MCP 客户端用来跟 bot 对话，
 * 采集链路（二维码、进度、报表）没有必要分成两条。宿主里页面 origin 是
 * `trae-mcp-app://<id>`，所以身份用请求头里的会话 token，而不是 cookie。
 *
 * 报表包只认三个方法（start / subscribe / getReport），不认识 HTTP、SSE 或工具名；
 * 这里用轮询实现 subscribe（`/zzz/poll` 返回增量事件），语义完全沿用执行内核：
 * `events` 是 core-service 原样的 seq/type/data，报表包会按 seq 去重。
 * 所以这里**不自己造阶段**，只在 run 结束时把内核状态翻译成 done / error / cancelled。
 */
import type { LoginAdapter, LoginEvent, Report } from '@atian25/zzz-stats-report';
import type { PollPayload } from '../shared/schema.js';

/** 轮询间隔：一次采集 1~2 分钟，1.2 秒足够顺滑，也不会把服务刷爆。 */
const POLL_MS = 1200;
/** 单次轮询的超时：卡住就永远不会 resolve，表现成「一直转圈」而没有任何错误。 */
const POLL_TIMEOUT_MS = 12000;
/** 连续这么多次拉不到进度就认输，把错误摆到面板上。 */
const MAX_FAILURES = 5;

export interface Client {
  callTool(args: { name: string; arguments: Record<string, unknown> }): Promise<unknown>;
}

function resultText(result: unknown): string {
  const content = (result as { content?: Array<{ type?: string; text?: string }> }).content ?? [];
  for (const item of content) if (typeof item?.text === 'string' && item.text.trim()) return item.text.trim();
  return '工具调用失败';
}

/** 统一走 `structuredContent`：业务失败（isError）一律抛出，由面板显示成可读错误。 */
export async function callTool<T>(client: Client, name: string, args: Record<string, unknown>): Promise<T> {
  const result = await client.callTool({ name, arguments: args });
  if ((result as { isError?: boolean }).isError) throw new Error(resultText(result));
  const structured = (result as { structuredContent?: unknown }).structuredContent;
  if (!structured || typeof structured !== 'object') throw new Error('宿主没有返回结构化结果');
  return structured as T;
}

/**
 * 会话 token：页面自己生成、存在 localStorage 里。
 *
 * 不用 cookie：宿主里的 iframe origin 是 `trae-mcp-app://<id>`，和站点不同源，
 * 跨源请求既不会带 cookie，也要过 CORS 预检。token 放在请求头里两边都能用，
 * 而且没有环境身份（不怕 CSRF），服务端才敢按 origin 回显 CORS 头。
 */
const SESSION_KEY = 'zzz-session-id';
const SESSION_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
let sessionId: string | null = null;

function getSessionId(): string {
  if (sessionId) return sessionId;
  try {
    const stored = window.localStorage.getItem(SESSION_KEY);
    if (stored && SESSION_PATTERN.test(stored)) { sessionId = stored; return stored; }
  } catch {
    // 沙箱里 localStorage 可能不可用：退回本页面内存，刷新后作废但功能不受影响。
  }
  const bytes = new Uint8Array(24);
  window.crypto.getRandomValues(bytes);
  sessionId = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  try {
    window.localStorage.setItem(SESSION_KEY, sessionId);
  } catch {
    // 存不下就只留内存。
  }
  return sessionId;
}

/**
 * 登录票据：服务端加密后下发，页面只负责保管，读不出米游社 Cookie。
 * 有票据时点「开启」就不再出二维码；服务重启/换浏览器/过期会自动回退扫码。
 */
const TICKET_KEY = 'zzz-login-ticket';

function readTicket(): string | null {
  try {
    return window.localStorage.getItem(TICKET_KEY);
  } catch {
    return null;
  }
}

function saveTicket(ticket: string | null | undefined): void {
  if (!ticket) return;
  try {
    window.localStorage.setItem(TICKET_KEY, ticket);
  } catch {
    // 存不下就下次再扫，不影响这次同步。
  }
}

/**
 * 换回服务端还回来的会话 token。
 *
 * 宿主 iframe 的 origin 是 `trae-mcp-app://<实例 id>`，每次打开/刷新都换一个，
 * localStorage 跟着清空：页面重新生成的 token 与上一次对不上，服务端看到的
 * 就是一个陌生人。`zzz_resume` 把上一次的 token 还回来，身份才对得上。
 */
function adoptSession(sid: string): void {
  if (!SESSION_PATTERN.test(sid)) return;
  sessionId = sid;
  try {
    window.localStorage.setItem(SESSION_KEY, sid);
  } catch {
    // 写不进去也不影响这次：内存里已经是同一个身份了。
  }
}

export interface RestoredRun {
  runId: string;
  status: string;
  /** 采集时的账号身份：刷新后顶部绳匠格靠它显示同一个头像与昵称。 */
  account: { nickname: string | null; uid: string | null; avatar: string | null } | null;
}

/**
 * 宿主里恢复上一次同步（会话身份 + 最近那条 run + 账号身份）。
 *
 * 浏览器里没有 MCP 客户端，恢复走自己的 IndexedDB（见 `web/cache.ts`），不进这里。
 * 失败不抛：恢复只是锦上添花，拿不到就当没有，用户点「开启」照常重新同步。
 */
export async function restoreFromHost(client: Client): Promise<RestoredRun | null> {
  try {
    const data = await callTool<{
      runId: string | null; status: string; session: string | null; ticket: string | null;
      account: { nickname: string | null; uid: string | null; avatar: string | null } | null;
    }>(client, 'zzz_resume', {});
    if (!data?.runId) return null;
    if (data.session) adoptSession(data.session);
    saveTicket(data.ticket);
    return { runId: data.runId, status: data.status, account: data.account ?? null };
  } catch (error) {
    console.warn('[zzz-adapter] 恢复上一次同步失败', error);
    return null;
  }
}

/**
 * 同源/跨源都用这一条：服务端只认 `x-zzz-session`，前端不持有任何环境凭据。
 *
 * 服务端把业务失败写成 `{ error }`（HTTP 400），这里原样抛出去，
 * 面板上看到的就是「二维码失效」这类具体原因，而不是「请求失败」。
 */
async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`/zzz${path}`, {
    credentials: 'omit',
    cache: 'no-store',
    ...init,
    headers: { 'x-zzz-session': getSessionId(), ...(init.headers ?? {}) },
  });
  const data = await response.json().catch(() => null) as (T & { error?: string }) | null;
  if (!response.ok) throw new Error(data?.error ?? `请求失败（HTTP ${response.status}）`);
  if (!data) throw new Error('服务没有返回内容，请稍后重试。');
  return data;
}

function post<T>(path: string, body: Record<string, unknown> = {}): Promise<T> {
  return request<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function createHttpAdapter(): LoginAdapter {
  return {
    /**
     * 每次点「开启 / 更新档案」都开新的一单。
     *
     * 以前这里还有一条 `#run=<runId>` 的续跑分支（刷新后把地址栏那条 run 找回来），
     * 已经删掉：宿主 iframe 每次刷新换 origin，hash 跟着没；浏览器里已有的档案走
     * IndexedDB / 服务端恢复，用不上它；而它跑完不会自己清，导致「刷新后点更新档案
     * 反而把旧报表重放一遍」。真正需要续跑的场景是扫码中途刷新，代价可以接受——
     * 重新点一次，有票据时还能免扫码。
     */
    async start() {
      const ticket = readTicket();
      const started = await post<{ runId: string | null; message: string }>('/start', ticket ? { ticket } : {});
      if (!started?.runId) throw new Error(started?.message || '没能开始这次同步');
      return { runId: started.runId };
    },

    subscribe(runId: string, onEvent: (event: LoginEvent) => void, onConnection?: (state: string) => void) {
      let alive = true;
      let seq = 0;
      let timer = 0;
      let failures = 0;
      let logged = 0;
      const schedule = () => { if (alive) timer = window.setTimeout(() => { void tick(); }, POLL_MS); };
      /*
       * 组件的事件处理抛错不能让轮询停摆：`tick` 里任何一个未捕获异常
       * 都会让这条 promise 静默 reject，后面没有人再 schedule。
       */
      const emit = (event: LoginEvent) => {
        try {
          onEvent(event);
        } catch (error) {
          if (logged++ < 3) console.error('[zzz-adapter] 事件处理失败', error);
        }
      };
      const failed = (error: unknown) => {
        failures += 1;
        // 控制台是宿主唯一的取证入口（`logs console` 能读到），失败前三笔各记一条。
        if (logged++ < 3) console.error('[zzz-adapter] 拉取进度失败', error);
        if (failures < MAX_FAILURES) {
          onConnection?.('reconnecting');
          schedule();
          return;
        }
        emit({ type: 'error', data: { message: '连不上服务，请重新开始一次同步。' } });
      };
      const tick = async () => {
        let snapshot: PollPayload;
        let timeout = 0;
        try {
          snapshot = await Promise.race([
            request<PollPayload>(`/poll?runId=${encodeURIComponent(runId)}&afterSeq=${seq}`),
            new Promise<never>((_, reject) => {
              timeout = window.setTimeout(() => reject(new Error(`拉取进度超时（${POLL_TIMEOUT_MS}ms）`)), POLL_TIMEOUT_MS);
            }),
          ]);
        } catch (error) {
          if (!alive) return;
          failed(error);
          return;
        } finally {
          window.clearTimeout(timeout);
        }
        if (!alive) return;
        failures = 0;
        onConnection?.('connected');
        // 登录成功那一刻服务端就会带上票据（之后每次轮询都会重发同一张）。
        saveTicket(snapshot.ticket);
        for (const event of snapshot.events ?? []) {
          if (event.seq > seq) seq = event.seq;
          // 阶段文案由报表包自己决定（「已扫码，等待确认」→ 头像下方那行「请在手机上确认」）。
          const data: Record<string, unknown> = { ...(event.data as Record<string, unknown>), seq: event.seq };
          // `seq` 必须带回去：组件按 `data.seq` 去重，丢了就会重放同一批事件。
          emit({ type: event.type, data });
        }
        if (snapshot.status === 'ready') { emit({ type: 'done', data: {} }); return; }
        if (snapshot.status === 'failed') { emit({ type: 'error', data: { message: snapshot.error || '同步失败，请重新开始' } }); return; }
        if (snapshot.status === 'cancelled') { emit({ type: 'cancelled', data: {} }); return; }
        if (snapshot.status === 'missing') {
          // 档案过期或不存在：直接报错，让用户重新点一次。
          emit({ type: 'error', data: { message: snapshot.error || '这次同步已结束，请重新开始' } });
          return;
        }
        schedule();
      };
      void tick();
      return () => { alive = false; window.clearTimeout(timer); };
    },

    async getReport(runId: string, options) {
      const data = await request<{ report: Record<string, unknown> }>(`/report?runId=${encodeURIComponent(runId)}`, { signal: options?.signal });
      return data.report as unknown as Report;
    },
  };
}
