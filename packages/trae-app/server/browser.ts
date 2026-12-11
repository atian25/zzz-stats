/**
 * 浏览器 / 宿主内页面共用的 HTTP 采集通道。
 *
 * 页面（`index.html` 与宿主里的 `mcp-app.html`）走的是同一份 API，
 * 区别只有「宿主里多一个 MCP 客户端，用于把结果挂到 TRAE 账号上供 bot 对话」。
 *
 * ## 为什么是 token 而不是 cookie
 *
 * 宿主里的页面不是站点同源：它的 origin 是 `trae-mcp-app://<instance-id>`，
 * 请求走 `<base href="<站点 origin>/">` 落回站点。实测（客户端控制台）：
 * `POST /zzz/start` 被 CORS 预检拦掉——cookie 那条路在这里根本走不通，
 * 而且跨源请求默认也不带第三方 cookie。所以改成**页面自己生成会话 token**
 * 放在 `x-zzz-session` 头里，服务端只认这个头：
 *
 *   - 跨源也能用（配合下面的 CORS 放行）；
 *   - 没有环境身份，因此不怕 CSRF，可以按请求 origin 回显 `Access-Control-Allow-Origin`；
 *   - 抽卡记录仍然只归这个 token，别人拿到链接看不到。
 *
 * 路径刻意**不放在 `/api` 下**：框架会把 `/api` 前缀整段交给 TRAE 网页登录，
 * 而这里的用户是匿名访客。
 */
import type { Express, Request, Response } from 'express';
import * as runs from '../src/runs.js';

/** 页面自带的会话头（localStorage 里持久化，刷新后仍然认得出自己那条档案）。 */
const SESSION_HEADER = 'x-zzz-session';
/** 只接受页面签发的那种形状，避免把任意值当身份。 */
const SID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

function sidOf(req: Request): string | null {
  const raw = req.headers[SESSION_HEADER];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return SID_PATTERN.test(trimmed) ? trimmed : null;
}

/**
 * 跨源放行：宿主 iframe 的 origin 是 `trae-mcp-app://…`，必须回显它，
 * 否则预检与响应都会被浏览器丢掉（这就是「一直转圈」的真因）。
 *
 * 明文回显任意 origin 是安全的：身份只认请求头里的 token，没有 cookie、
 * 没有环境凭据，第三方站点拿到响应也看不到别人的数据。
 */
function allowOrigin(req: Request, res: Response): void {
  const origin = req.headers.origin;
  if (typeof origin !== 'string' || !origin) return;
  res.set('Access-Control-Allow-Origin', origin);
  res.set('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.set('Access-Control-Allow-Headers', `content-type, ${SESSION_HEADER}`);
  res.set('Access-Control-Max-Age', '600');
  res.set('Vary', 'Origin');
}

/** `web:` 前缀保证与 TRAE 的 seshat subject 不会撞车。 */
const subjectOf = (sid: string): string => `web:${sid}`;
/** 没有会话的访客：只读分享链接，`runs.poll` 会走 sharedPoll。 */
const GUEST = 'web:anonymous';

function messageOf(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error) return String((error as { message: unknown }).message);
  return String(error ?? '请求失败');
}

/**
 * 统一错误形状：页面只认 `{ error }`，拿到的就是能展示给用户的那句话。
 * 不交给框架的 `errorHandler`：它会把一切压成 `{ error: 'request_failed' }`。
 */
async function reply<T>(res: Response, work: () => Promise<T> | T): Promise<void> {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await work());
  } catch (error) {
    res.status(400).json({ error: messageOf(error) });
  }
}

/** 写操作必须有会话：没有 token 就分不清是谁的皮肤，直接拒绝。 */
function needSid(req: Request): string {
  const sid = sidOf(req);
  if (!sid) throw new Error('会话已失效，请刷新页面后重试。');
  return sid;
}

export function mountBrowserChannel(app: Express): void {
  /*
   * CORS 预检统一在这里收口：带 `Content-Type: application/json` 的 POST 与
   * 带自定义头的 GET 都会先发 OPTIONS，不回 204 + 放行头，浏览器不会发真请求。
   */
  app.use('/zzz', (req, res, next) => {
    allowOrigin(req, res);
    if (req.method === 'OPTIONS') { res.status(204).end(); return; }
    next();
  });

  app.post('/zzz/start', (req, res) => reply(res, async () => {
    const subject = subjectOf(needSid(req));
    /*
     * 重复点「开启」不该开两条 run：同一个人已经有在跑的那条，直接还给他，
     * 二维码会在下一次轮询里重放出来。
     */
    const current = await runs.resume(subject);
    if (current?.status === 'running') {
      return { runId: current.runId, message: '上一次同步还在进行，请用米游社 App 扫码授权。' };
    }
    // 页面带来的加密登录票据：能解开就不出二维码，直接复用登录态。
    const ticket = String((req.body as { ticket?: unknown } | undefined)?.ticket ?? '');
    return runs.start(subject, ticket || null);
  }));

  app.get('/zzz/poll', (req, res) => {
    // 分享链接的访客没有会话也能看「好了没有」；不是本人时只回状态，不回事件。
    const sid = sidOf(req);
    const subject = sid ? subjectOf(sid) : GUEST;
    const runId = String(req.query.runId ?? '');
    const afterSeq = Number(req.query.afterSeq ?? 0);
    return reply(res, async () => {
      const snapshot = await runs.poll(subject, runId, Number.isFinite(afterSeq) ? afterSeq : 0);
      /*
       * 票据只回给本人：分享链接的访客拿到也没用（AAD 绑定了发起人的 token），
       * 但没必要把别人的密文塞进他的响应里。
       */
      const ticket = sid && snapshot.owner ? runs.ticketOf(subject) : null;
      return { ...snapshot, ticket };
    });
  });

  app.get('/zzz/report', (req, res) => {
    // 已完成的报表按 runId 读，不校验归属（`sharedReport()` 的既有约定）。
    const runId = String(req.query.runId ?? '');
    return reply(res, async () => ({ report: await runs.sharedReport(runId) }));
  });

  app.post('/zzz/cancel', (req, res) => reply(res, () => {
    const subject = subjectOf(needSid(req));
    const runId = String((req.body as { runId?: unknown } | undefined)?.runId ?? '');
    return runs.cancel(subject, runId);
  }));
}
