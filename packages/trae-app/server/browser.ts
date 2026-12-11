/**
 * 浏览器 / 宿主内页面共用的 HTTP 采集通道。
 *
 * 页面（`index.html` 与宿主里的 `mcp-app.html`）走的是同一份同源 API，
 * 区别只有「宿主里多一个 MCP 客户端，用于把结果挂到 TRAE 账号上供 bot 对话」。
 *
 * 身份来自 **httpOnly cookie 里的随机 session id**，与 TRAE 登录身份隔离：
 *   - 抽卡记录只给这个浏览器，别人拿到链接看不到；
 *   - 没有 TRAE 账号的人也能扫码，不需要先登录豆包。
 *
 * 路径刻意**不放在 `/api` 下**：框架会把 `/api` 前缀整段交给 TRAE 网页登录，
 * 而这里的用户是匿名访客。安全边界由 cookie 会话与 `runs` 的归属校验负责。
 */
import { randomBytes } from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { setCookie } from '@byted-trae/trae-app-runtime/http';
import * as runs from '../src/runs.js';

/** 会话 cookie：30 天，够用户下次打开还认得出自己那条档案。 */
const COOKIE = 'zzz_sid';
const MAX_AGE = 30 * 24 * 60 * 60;
/** 只接受自己签发过的形状，避免把任意 cookie 值当身份。 */
const SID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

function sidOf(req: Request): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    if (part.slice(0, index).trim() !== COOKIE) continue;
    const value = part.slice(index + 1).trim();
    return SID_PATTERN.test(value) ? value : null;
  }
  return null;
}

/** 首次访问就种下会话：扫码、进度、报表都按这个 id 归属。 */
function ensureSid(req: Request, res: Response): string {
  const existing = sidOf(req);
  if (existing) return existing;
  const sid = randomBytes(24).toString('base64url');
  const forwarded = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim();
  const secure = (forwarded || req.protocol) === 'https';
  setCookie(res, COOKIE, sid, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: MAX_AGE, secure });
  return sid;
}

/** `web:` 前缀保证与 TRAE 的 seshat subject 不会撞车。 */
const subjectOf = (sid: string): string => `web:${sid}`;

function messageOf(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error) return String((error as { message: unknown }).message);
  return String(error ?? '请求失败');
}

/**
 * 统一错误形状：页面只认 `{ error }`，拿到的就是能展示给用户的那句话。
 *
 * 不交给框架的 `errorHandler`：它会把一切压成 `{ error: 'request_failed' }`，
 * 用户看到的是「同步失败」却不知道失败在哪一步。
 */
async function reply<T>(res: Response, work: () => Promise<T> | T): Promise<void> {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await work());
  } catch (error) {
    res.status(400).json({ error: messageOf(error) });
  }
}

export function mountBrowserChannel(app: Express): void {
  app.post('/zzz/start', (req, res) => {
    const subject = subjectOf(ensureSid(req, res));
    return reply(res, async () => {
      /*
       * 重复点「开启」不该开两条 run：同一个人已经有在跑的那条，直接还给他，
       * 二维码会在下一次轮询里重放出来。
       */
      const current = await runs.resume(subject);
      if (current?.status === 'running') {
        return { runId: current.runId, message: '上一次同步还在进行，请用米游社 App 扫码授权。' };
      }
      return runs.start(subject);
    });
  });

  app.get('/zzz/poll', (req, res) => {
    /*
     * 分享链接的访客没有 cookie 也要能看「好了没有」，所以这里同样种会话：
     * 新会话对这条 run 不是 owner，`runs.poll` 会走只读的 sharedPoll。
     */
    const subject = subjectOf(ensureSid(req, res));
    const runId = String(req.query.runId ?? '');
    const afterSeq = Number(req.query.afterSeq ?? 0);
    return reply(res, () => runs.poll(subject, runId, Number.isFinite(afterSeq) ? afterSeq : 0));
  });

  app.get('/zzz/report', (req, res) => {
    // 已完成的报表是分享物，按 runId 读，不再校验归属（与 `#run=` 语义一致）。
    const runId = String(req.query.runId ?? '');
    return reply(res, async () => ({ report: await runs.sharedReport(runId) }));
  });

  app.post('/zzz/cancel', (req, res) => {
    const subject = subjectOf(ensureSid(req, res));
    const runId = String((req.body as { runId?: unknown } | undefined)?.runId ?? '');
    return reply(res, () => runs.cancel(subject, runId));
  });
}
