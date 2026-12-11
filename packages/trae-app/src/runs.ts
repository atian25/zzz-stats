/**
 * App 侧的采集编排：把「一次扫码 → 取数 → 报表数据」跑起来，并按用户隔离。
 *
 * 编排内核是 `@atian25/zzz-stats-core-service`（与本地 Web 服务、CLI 共用同一份实现）：
 * run 表、登录/取数流程、进度事件、TTL 回收、凭据脱敏都在里面。
 * 以前这里放的是手工 cp 过来的副本，源码一改就得记得重新 cp（漏过一次，头像字段因此丢了）。
 *
 * 登录态按**浏览器 token**（页面带来的 `x-zzz-session`）复用，不再每次扫码：
 *   - 服务端内存里存 SDK 的 session（含 Cookie），键是 token；
 *   - 同时签一张**加密票据**交给页面存 localStorage，服务重启后还能凭它复活；
 *   - 换浏览器 / 清 localStorage / 票据过期 = 新身份，照样扫码。
 *
 * 为什么不是全局缓存：App 是多人共用的服务，只要有「最近一次登录」这种全局槽位，
 * B 打开点一下就能看到 A 的抽卡记录。票据的 AAD 绑定了 token，搬到别的会话解不开。
 */
import { collect, login as sdkLogin, restoreSession } from '@atian25/zzz-stats-sdk';
import { createRunService } from '@atian25/zzz-stats-core-service';
import type { RunEvent, RunState } from '@atian25/zzz-stats-core-service';
import { prepareReport } from './report.js';
import { open as openTicket, seal } from './tickets.js';
import type { StoredLogin } from './tickets.js';

/** 结束的 run 保留 30 分钟：够用户关掉面板再回来看到刚才那份报表。 */
const TTL_MS = 30 * 60 * 1000;
/** 并发上限只是防 OOM，不是「单人独占」；满了返回 busy，不踢掉别人。 */
const MAX_RUNS = 8;
const REAP_MS = 60 * 1000;

/*
 * 二维码轮询的容错**在 SDK 里**（0.1.5 起：`login-node.mjs` 的 `retryableStatusError`，
 * 覆盖 -3503 风控、5xx/429、非 JSON 响应与网络异常，-3501 终态不重试）。
 *
 * 这里曾包过一层 `resilientFetch` 兜底，因为 App 只能装 npm 上已发布的版本，而带重试的那版
 * 当时还没发。两层重试叠起来最坏是 10×10 次，反而把「二维码失效」拖成几十秒，
 * 所以升级到 `@atian25/zzz-stats-sdk@^0.1.5` 后整段删掉了。**不要再在这里加重试。**
 */

/** 把 SDK 错误里对排查有用的字段摘出来（凭据不进日志）。 */
function describeError(error: unknown): string {
  const bag = (error ?? {}) as { code?: unknown; message?: unknown; retcode?: unknown; httpStatus?: unknown };
  const parts = [String(bag.code ?? 'ERROR')];
  if (bag.retcode !== undefined) parts.push(`retcode=${String(bag.retcode)}`);
  if (bag.httpStatus !== undefined) parts.push(`http=${String(bag.httpStatus)}`);
  parts.push(String(bag.message ?? error ?? ''));
  return parts.join(' · ');
}

/** SDK `login()` 返回的会话里，这里关心的那几个字段。 */
interface LoginSession {
  gameUid?: string | null;
  avatar?: string | null;
}

/**
 * 同账号上一次取到的头像（`gameUid → https URL`）。
 *
 * 米游社的头像接口是 best-effort：云端偶发超时/风控时 SDK 回 null，页面就退回昵称首字。
 * 记一份最近的能显著减少「时好时坏」，代价只是一张图几十 KB 的字符串。
 * 上限 32 条，只存本进程内存，不落盘。
 */
const avatarByUid = new Map<string, string>();
function rememberAvatar(gameUid: unknown, avatar: string): void {
  const uid = String(gameUid ?? '');
  if (!uid) return;
  if (avatarByUid.size > 32 && !avatarByUid.has(uid)) avatarByUid.delete(avatarByUid.keys().next().value as string);
  avatarByUid.set(uid, avatar);
}

/** SDK 的 `login`，补一条「二维码签发用时」日志；失败时把错误码摊进文案。 */
const login = async (options: Record<string, unknown>) => {
  /*
   * 「申请二维码…」停多久，取决于这一步的耗时（宿主冷启动 + passport 往返）。
   * 页面只看到一句话，不知道卡在哪儿，所以在这里留一条带毫秒数的日志：
   * 服务端几百毫秒而用户等了好几秒，就说明时间花在宿主/端上，不是上游。
   */
  const startedAt = Date.now();
  const onProgress = options.onProgress as ((event: { stage?: string; status?: string }) => unknown) | undefined;
  try {
    const session = await sdkLogin({
      ...options,
      onProgress: (event: { stage?: string; status?: string }) => {
        if (event?.stage === 'login' && event?.status === 'qr-issued') {
          console.log(`[zzz] 二维码签发用时 ${Date.now() - startedAt}ms`);
        }
        return onProgress?.(event);
      },
    }) as LoginSession;
    /*
     * 头像是 SDK 的 **best-effort** 项（`fetchAccountAvatar` 取不到就回 null，不影响登录）。
     * 这里补两件事：
     *   1. 拿到就按 gameUid 记一份：米游社那头偶发超时/风控时，下一次同账号还能用上；
     *   2. 没拿到也留一条日志 —— 页面上的表现是「退回昵称首字」，
     *      而首字和「代理 404」长得一样，不写清楚就分不出是没取到还是没加载出来。
     */
    if (session.avatar) {
      rememberAvatar(session.gameUid, session.avatar);
    } else {
      const cached = session.gameUid ? avatarByUid.get(String(session.gameUid)) : undefined;
      if (cached) {
        session.avatar = cached;
        console.log('[zzz] 本次登录没取到头像，用同账号上一次的');
      } else {
        console.log('[zzz] 本次登录没取到头像（SDK best-effort 失败），页面会退回昵称首字');
      }
    }
    return session;
  } catch (error) {
    const detail = describeError(error);
    // 运行时日志是排查现场（`trae-appctl logs runtime`），错误码必须留在这里。
    console.error('[zzz] 登录失败', detail);
    /*
     * 把码补进错误文案：编排内核只把 `message` 抛给页面，页面弹的是这句话。
     * 「查询登录态失败（retcode=-3503）」比「查询登录态失败」能省一整轮排查。
     * 直接改 message 而不是包一层：`code` / `name` 还要被内核用来识别取消。
     */
    if (error && typeof error === 'object' && 'message' in error) {
      const target = error as { message: string };
      if (typeof target.message === 'string' && !target.message.includes(detail)) target.message = `${target.message}（${detail}）`;
    }
    throw error;
  }
};

/**
 * 浏览器 token → 已经登录过的 SDK session（含 Cookie，**不出服务端**）。
 *
 * 键就是页面带来的 `x-zzz-session`（subject）：换浏览器 / 清掉 localStorage 就是新键，
 * 仍然要扫码；不会出现「B 点一下看到 A 的数据」的全局槽位。
 *
 * 过期判断放在这里而不是交给编排内核：内核只认 `take/keep/drop` 三个动作，
 * 由宿主决定一份登录态能活多久。Cookie 真过期时内核会捕获 `AUTH_EXPIRED`
 * 并自动换一张新码让用户扫（见 core-service 的复用回退），这里不用重复处理。
 */
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 与票据一致（见 src/tickets.ts）
interface CachedLogin { session: LoginSessionRef; expiresAt: number }
const loginSessions = new Map<string, CachedLogin>();
/** 浏览器 token → 加密票据（页面自己保管，跨进程重启后还能用）。 */
const loginTickets = new Map<string, string>();

/** 编排内核借用的 session 形状（`collect()` 只要求这些字段）。 */
interface LoginSessionRef {
  channel: 'node';
  gameUid: string;
  nickname: string | null;
  avatar: string | null;
  region: string;
  cookieHeader: string;
  close: () => Promise<void>;
}

function revive(stored: StoredLogin): LoginSessionRef {
  /*
   * 用 SDK 的 `restoreSession` 重建，而不是在这里手拼 {channel, cookieHeader, close}：
   * 手拼的是 SDK 的内部形状，字段一改就会在 `collect()` 的参数校验里炸，而且报错点在采集阶段。
   */
  return restoreSession({
    gameUid: stored.gameUid,
    cookieHeader: stored.cookie,
    nickname: stored.nickname,
    avatar: stored.avatar,
  }) as LoginSessionRef;
}

/** 从内核给的 session 里摘出能重建票据的字段；缺 `cookieHeader` 就不签。 */
function sealSession(subject: string, session: LoginSessionRef): string | null {
  if (!session?.cookieHeader || !/^\d+$/.test(String(session.gameUid ?? ''))) return null;
  return seal(subject, {
    gameUid: String(session.gameUid),
    nickname: session.nickname ?? null,
    avatar: session.avatar ?? null,
    cookie: session.cookieHeader,
  });
}

const sessions = {
  take(subject: string): LoginSessionRef | null {
    const cached = loginSessions.get(subject);
    if (!cached) return null;
    if (cached.expiresAt <= Date.now()) { loginSessions.delete(subject); return null; }
    return cached.session;
  },
  keep(subject: string, session: LoginSessionRef): void {
    if (!subject) return;
    loginSessions.set(subject, { session, expiresAt: Date.now() + SESSION_TTL_MS });
    const ticket = sealSession(subject, session);
    if (ticket) loginTickets.set(subject, ticket);
  },
  drop(subject: string): void {
    loginSessions.delete(subject);
    loginTickets.delete(subject);
  },
};

const service = createRunService({
  sdk: { login, collect },
  channel: 'node',
  maxRuns: MAX_RUNS,
  ttlMs: TTL_MS,
  sessions,
  validate: (files) => {
    // 采集完先试算一次：数据自相矛盾（fatal）当场失败，不等用户点开报表。
    const checked = prepareReport(files);
    return { fatal: checked.fatal, note: checked.notes.length ? checked.notes.join('；') : undefined };
  },
  logger: console,
});

/** runId → 归属的 TRAE 账号。**所有按 run 的读取都要过这一层**。 */
const owners = new Map<string, string>();
/** 账号 → 最近一次 runId（面板关掉再打开时续上刚才那份）。 */
const latest = new Map<string, string>();
/**
 * 账号 → 那次采集所用页面的会话 token（`web:` 后面的部分）。
 *
 * 宿主 iframe 的 origin 是 `trae-mcp-app://<实例 id>`，每次打开/刷新都会换一个，
 * localStorage 跟着清空：页面重新生成的 token 和上一次的对不上，run 归属、
 * 登录态、票据全都找不到。所以这里替账号记一份，刷新后由服务端还回去。
 */
const pageSessions = new Map<string, string>();
/** 页面会话的 subject 前缀，与 `server/browser.ts` 的 `subjectOf()` 保持一致。 */
const WEB_PREFIX = 'web:';


let reaper: ReturnType<typeof setInterval> | null = null;

export function startReaper(): void {
  if (reaper) return;
  reaper = setInterval(() => { void service.reap(); }, REAP_MS);
  // 定时器不该拖住进程退出：unref 之后 Claude/TRAE 关闭时不会被它卡住。
  reaper.unref?.();
}

export async function dispose(): Promise<void> {
  if (reaper) { clearInterval(reaper); reaper = null; }
  await service.dispose();
}

/**
 * 归属检查：**发起、扫码、取消**都只给本人（runId 在这几条上不是凭据）。
 *
 * 已完成的报表是例外：`/zzz/report?runId` 不校验归属，拿到 runId 就能看那一份，
 * 见 `sharedPoll()` 与 `sharedReport()`。所以读报表不再过这里。
 * （页面上那个 `#run=` 锚点已经删掉，这条约定现在只对内部/调试调用有意义。）
 *
 * 顺带回收：core-service 按 TTL 丢掉 run 之后，这里的归属与索引也一起清掉，
 * 否则长跑的服务会攒下几百条只增不减的小记录。
 */
function owned(subject: string, runId: string): string | null {
  const id = String(runId ?? '');
  if (!id) return null;
  if (!service.has(id)) {
    owners.delete(id);
    if (latest.get(subject) === id) latest.delete(subject);
    return null;
  }
  return owners.get(id) === subject ? id : null;
}

export type StartResult = {
  runId: string | null;
  message: string;
}

/**
 * 开一次同步。`ticket` 是页面从 localStorage 带回来的加密登录票据：
 * 能解开就不出二维码，直接复用登录态取数；解不开/过期就当没有，照常扫码。
 */
export async function start(subject: string, ticket?: string | null): Promise<StartResult> {
  if (ticket && !loginSessions.has(subject)) {
    const stored = openTicket(subject, ticket);
    if (stored) loginSessions.set(subject, { session: revive(stored), expiresAt: Date.now() + SESSION_TTL_MS });
    /*
     * 解不开只可能是三种：密钥变了（例如换了部署环境却没带 ZZZ_TICKET_KEY）、
     * 票据过期、或者被改过。三种都按「没有票据」处理，照常出二维码，
     * 但要在日志里写一句——否则现场只看到「又要扫码」，分不清是失效还是没生效。
     */
    else console.log('[zzz] 登录票据无法解开（密钥变更 / 过期 / 被改动），回退到扫码');
  }
  const started = await service.start({ sessionId: subject });
  if (!started.ok) return { runId: null, message: started.message };
  owners.set(started.runId, subject);
  latest.set(subject, started.runId);
  return {
    runId: started.runId,
    message: '同步已开始。请在应用面板里用米游社 App 扫码授权，授权后会自动取数并展示调频档案。',
  };
}

/**
 * 这个浏览器 token 对应的加密票据（没登录过就是 null）。
 * 页面把它存进 localStorage，下次点「开启」时带回来，省掉一次扫码。
 */
export function ticketOf(subject: string): string | null {
  return loginTickets.get(subject) ?? null;
}

/**
 * 把一条已完成的 run 挂到 TRAE 账号上。
 *
 * 页面采集用的是浏览器 cookie 身份（匿名也能扫码），而对话侧只能用 TRAE 账号身份读；
 * 宿主里的页面在采集完成后调一次，这份档案才能被 `zzz_get_summary` 查到。
 *
 * 只换归属、不看请求者原本身份：runId 是随机的，只出现在本人的页面里；
 * 分享链接只外发报表，不发二维码与进度。
 */
export async function attach(subject: string, runId: string): Promise<{ ok: boolean; message: string; nickname: string | null }> {
  const id = String(runId ?? '');
  if (!id || !service.has(id)) return { ok: false, message: '这次同步已结束或不存在。', nickname: null };
  const state = await service.state(id);
  if (!state) return { ok: false, message: '这次同步已结束或不存在。', nickname: null };
  /*
   * 记下这次采集用的页面 token 再改归属：宿主里的页面刷新后 localStorage 是空的，
   * 只能靠 `restore()` 把它还回去，否则「已完成的档案」在页面上也就只剩个链接。
   */
  const pageSubject = owners.get(id);
  if (pageSubject?.startsWith(WEB_PREFIX)) pageSessions.set(subject, pageSubject.slice(WEB_PREFIX.length));
  owners.set(id, subject);
  latest.set(subject, id);
  return { ok: true, message: '这份调频档案已经可以在对话里查询了。', nickname: state.nickname ?? null };
}

export type RunStatus = 'missing' | 'running' | 'ready' | 'failed' | 'cancelled';

function statusOf(state: RunState): RunStatus {
  if (state.cancelled) return 'cancelled';
  if (state.error) return 'failed';
  if (state.finished) return state.hasReport ? 'ready' : 'failed';
  return 'running';
}

export type PollResult = {
  status: RunStatus;
  runId: string;
  stage: string;
  events: RunEvent[];
  nickname: string | null;
  uid: string | null;
  error: string | null;
  liveCount: number;
  /** 调用者是不是这条 run 的发起人。false = 用分享链接打开的别人那一份。 */
  owner: boolean;
}

const STAGE_OF = (events: RunEvent[]): string => {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    if (events[i].type === 'stage') return String(events[i].data?.label ?? '');
  }
  return '';
};

/**
 * 页面轮询：只回 `afterSeq` 之后的新事件，避免每秒钟把整条进度重发一遍。
 *
 * 二维码**就在 `qr` 事件里**，不单独再复制一份：页面把它缓存在自己的 state 里，
 * 按 `issuedAt + ttlMs` 算倒计时；重开面板时 afterSeq 从 0 开始，事件重放就又拿到同一张码了。
 *
 * 不是本人时走 `sharedPoll()`：分享链接只能看「好了没有」，拿不到事件。
 */
export async function poll(subject: string, runId: string, afterSeq: number): Promise<PollResult> {
  const id = owned(subject, runId);
  if (!id) return sharedPoll(runId);
  const state = await service.state(id);
  const events = (await service.events(id)) ?? [];
  if (!state) return missingPoll();
  const status = statusOf(state);
  return {
    status,
    runId: id,
    stage: STAGE_OF(events),
    events: events.filter((event) => event.seq > afterSeq),
    nickname: state.nickname,
    uid: state.uid,
    error: state.error,
    liveCount: service.liveCount(),
    owner: true,
  };
}

const missingPoll = (): PollResult => ({
  status: 'missing', runId: '', stage: '', events: [],
  nickname: null, uid: null, error: '这次同步已结束或不存在，请重新开始。',
  liveCount: service.liveCount(), owner: false,
});

/**
 * 分享链接的轮询：**不校验归属**，但只回状态。
 *
 * 事件里带着 `qr`（那就是一张还能被扫的登录码）和明细日志，**绝不外发**——
 * 分享出去的是「TA 的报表」，不是「TA 的登录二维码」。
 * 所以别人打开的链接在扫码期间只会看到「还在同步」，完成后才拿到报表。
 */
async function sharedPoll(runId: string): Promise<PollResult> {
  const id = String(runId ?? '');
  const expired: PollResult = {
    ...missingPoll(),
    // 中性措辞：发起人刷新过期链接和访客打开失效分享都会看到这一条。
    error: '这份档案已失效：它只在内存里保留 30 分钟，请重新同步一次。',
  };
  if (!id || !service.has(id)) return expired;
  const state = await service.state(id);
  if (!state) return expired;
  const status = statusOf(state);
  return {
    status,
    runId: id,
    stage: '',
    events: [],
    // 昵称/UID 要等报表就绪才给：扫码期间它们还不属于「分享出去的那份档案」。
    nickname: status === 'ready' ? state.nickname : null,
    uid: status === 'ready' ? state.uid : null,
    error: state.error,
    liveCount: service.liveCount(),
    owner: false,
  };
}

/** 模型可见的进度：**不含二维码、不含明细日志**，只回答「现在到哪一步了」。仍只给本人。 */
export async function progress(subject: string, runId: string): Promise<{ status: RunStatus; stage: string; nickname: string | null; error: string | null }> {
  const id = owned(subject, runId);
  if (!id) return { status: 'missing', stage: '', nickname: null, error: '这次同步已结束或不存在。' };
  const state = await service.state(id);
  if (!state) return { status: 'missing', stage: '', nickname: null, error: '这次同步已结束或不存在。' };
  const events = (await service.events(id)) ?? [];
  return { status: statusOf(state), stage: STAGE_OF(events), nickname: state.nickname, error: state.error };
}

/** 报表对象：**每次现算**，不缓存产物（改口径/配置后刷新即生效）。 */
async function readReport(id: string): Promise<Record<string, unknown>> {
  const files = await service.files(id);
  if (!files) throw new Error('这次同步还没有可用数据，请等进度走完。');
  const prepared = prepareReport(files);
  if (prepared.fatal.length) throw new Error(`报表数据校验失败：${prepared.fatal.join('；')}`);
  return prepared.report;
}

/** 本人读取（模型侧摘要走它）：过归属检查。 */
export async function reportOf(subject: string, runId: string): Promise<Record<string, unknown>> {
  const id = owned(subject, runId);
  if (!id) throw new Error('这次同步已结束或不存在，请重新开始。');
  return readReport(id);
}

/**
 * 按 runId 读的报表：**不校验归属**，谁拿到 runId 都能读到这一份。
 *
 * 门槛只剩「已经采完」：扫码中的 run 没有数据（`files` 还是 null），
 * 而且它的二维码与进度也不会经分享链路外发（见 `sharedPoll()`）。
 */
export async function sharedReport(runId: string): Promise<Record<string, unknown>> {
  const id = String(runId ?? '');
  if (!id || !service.has(id)) throw new Error('这条分享链接已失效：档案只在内存保留 30 分钟，请让 TA 重新同步一次。');
  const state = await service.state(id);
  if (!state) throw new Error('这条分享链接已失效：档案只在内存保留 30 分钟，请让 TA 重新同步一次。');
  if (statusOf(state) !== 'ready') throw new Error('这份档案还没准备好，等 TA 同步完再刷新。');
  return readReport(id);
}

export async function cancel(subject: string, runId: string): Promise<{ ok: boolean; message: string }> {
  const id = owned(subject, runId);
  if (!id) return { ok: false, message: '这次同步已结束或不存在。' };
  await service.cancel(id, '用户重新开始');
  return { ok: true, message: '已取消这次同步。' };
}

/** 账号的最近一次 run（面板刚打开时用它决定显示什么）。 */
export async function resume(subject: string): Promise<{ runId: string; status: RunStatus; nickname: string | null; uid: string | null } | null> {
  const runId = latest.get(subject);
  if (!runId) return null;
  const id = owned(subject, runId);
  if (!id) { latest.delete(subject); return null; }
  const state = await service.state(id);
  if (!state) { latest.delete(subject); return null; }
  return { runId: id, status: statusOf(state), nickname: state.nickname ?? null, uid: state.uid ?? null };
}

export type RestoredRun = {
  runId: string;
  status: RunStatus;
  nickname: string | null;
  session: string | null;
  ticket: string | null;
  account: RestoredAccount | null;
};

/** 采集到的账号身份：报表里只有昵称/UID，**头像不在报表里**，只能从这里还原。 */
export type RestoredAccount = {
  nickname: string | null;
  uid: string | null;
  avatar: string | null;
};

/**
 * 宿主里的页面刷新后，把上一次同步整个还回去（run + 页面会话 token + 票据 + 账号身份）。
 *
 * 只回最近一条，且必须还在内存里（30 分钟 TTL）：跑完太久就让它重新同步，
 * 不要给一条取不到报表的 runId 让页面自己去撞。
 * 票据的 AAD 绑定了页面 token，所以 `session` 为 null 时票据也不给（给了也解不开）。
 *
 * 账号资料顺带一起回：页面刷新后顶部那个「绳匠」格子要还原成已绑定态（头像 + 昵称），
 * 这些字段只存在于登录会话与票据里，报表的 `meta` 拿不到头像。
 * 会话已经不在了（服务重启）就退回票据里那份；两样都没有就只给 run 状态里的昵称/UID。
 */
export async function restore(subject: string): Promise<RestoredRun | null> {
  const current = await resume(subject);
  if (!current) { pageSessions.delete(subject); return null; }
  const session = pageSessions.get(subject) ?? null;
  const pageSubject = session ? `${WEB_PREFIX}${session}` : null;
  const ticket = pageSubject ? loginTickets.get(pageSubject) ?? null : null;
  const login = pageSubject ? loginSessions.get(pageSubject)?.session ?? null : null;
  // 票据里就是同一份账号资料（昵称/游戏 UID/头像），只是不带 Cookie 出去。
  const stored = !login && pageSubject && ticket ? openTicket(pageSubject, ticket) : null;
  const uid = String(login?.gameUid ?? stored?.gameUid ?? current.uid ?? '') || null;
  const avatar = login?.avatar ?? stored?.avatar ?? (uid ? avatarByUid.get(uid) : null) ?? null;
  return {
    runId: current.runId,
    status: current.status,
    nickname: current.nickname,
    session,
    ticket,
    account: {
      nickname: login?.nickname ?? stored?.nickname ?? current.nickname ?? null,
      uid,
      avatar,
    },
  };
}

/** 一段给模型读的摘要：一两百个字说清「抽了多少、歪不歪、最新几金」。 */
export function summarize(report: Record<string, unknown>): string {
  const meta = (report.meta ?? {}) as Record<string, unknown>;
  const totals = (report.totals ?? {}) as Record<string, unknown>;
  const kpi = Array.isArray(report.kpi) ? (report.kpi as Array<Record<string, unknown>>) : [];
  const channels = Array.isArray(report.channels) ? (report.channels as Array<Record<string, unknown>>) : [];
  const items = Array.isArray(report.charSummary) ? (report.charSummary as Array<Record<string, unknown>>) : [];
  const lines: string[] = [];

  const who = [meta.nickname, meta.uid ? `UID ${meta.uid}` : '', meta.serverLabel].filter(Boolean).join(' · ');
  if (who) lines.push(who);
  const version = [meta.versionFrom, meta.versionTo].filter(Boolean).join('~');
  if (version) lines.push(`数据版本 ${version}`);

  const pulls = Number(totals.pulls ?? 0);
  const golds = Number(totals.golds ?? 0);
  if (pulls) lines.push(`累计调频 ${pulls} 抽，出金 ${golds} 次，平均 ${(pulls / Math.max(1, golds)).toFixed(1)} 抽/金`);
  if (kpi.length) lines.push(kpi.map((item) => `${item.label} ${item.value}${item.unit ?? ''}`).join('；'));

  for (const channel of channels) {
    const stats = (channel.stats ?? {}) as Record<string, unknown>;
    const pity = (channel.pity ?? {}) as Record<string, unknown>;
    const parts = [`${channel.label}：${Number(stats.pulls ?? 0)} 抽 / ${Number(stats.sCount ?? 0)} 金`];
    if (Number(stats.upCount ?? 0)) parts.push(`${Number(stats.upCount)} UP`);
    if (Number.isFinite(pity.cur) && Number.isFinite(pity.cap)) parts.push(`当前垫 ${Number(pity.cur)}/${Number(pity.cap)}`);
    lines.push(parts.join('，'));
  }

  const recent = items
    .filter((item) => Number.isFinite(item.lastTime))
    .sort((a, b) => Number(b.lastTime) - Number(a.lastTime))
    .slice(0, 5);
  if (recent.length) {
    lines.push(`最近出金：${recent.map((item) => {
      const weapon = String(item.itemType ?? '').includes('Weapon');
      return `${item.name}（${weapon ? '音擎' : '代理人'}，${Number(item.pulls ?? 0)} 抽${item.isUp ? '，UP' : ''}）`;
    }).join('、')}`);
  }
  return lines.join('\n');
}
