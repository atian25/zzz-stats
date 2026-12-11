/**
 * 登录态票据：把米游社的 Cookie **加密后**交给页面自己保管，省掉每次扫码。
 *
 * 为什么不做服务端全局缓存：这是多人共用的服务，任何全局槽位都会让 B 点一下
 * 就拉到 A 的数据。票据只认「同一个浏览器 token」（AAD 绑定了 `x-zzz-session`），
 * 换个浏览器就是一张新票据，仍然要扫码。
 *
 * 为什么加密而不是直接存 Cookie：
 *   - 明文 Cookie 落到 localStorage，页面上的任何脚本（含 XSS、浏览器扩展）都能读走；
 *   - 这里用 AES-256-GCM，密钥只在服务端，页面拿到的是一段密文。即使被读走，
 *     泄露的也只是「能重放的一张票」，拿不到米游社凭据本身，且 AAD 换了 session 就解不开。
 *
 * 密钥来源：环境变量 `ZZZ_TICKET_KEY`（hex 或 base64 的 32 字节）。
 * 平台没有配这个变量时退化成**每个进程随机一把**——这时票据在服务重启后失效，
 * 用户重扫一次即可（行为与没有本功能时一致），不会报错。
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * 票据有效期：米游社 `cookie_token` 本身能撑 30 天，但票据是**握着用户凭据的载体**，
 * 越短越安全。取 1 天：日常「同一浏览器隔一会儿再看」完全够用，过期重扫一次即可。
 */
export const TICKET_TTL_MS = 24 * 60 * 60 * 1000;

const KEY = loadKey();

function loadKey(): Buffer {
  const raw = process.env.ZZZ_TICKET_KEY?.trim();
  if (raw) {
    for (const candidate of [Buffer.from(raw, 'hex'), Buffer.from(raw, 'base64')]) {
      if (candidate.length === 32) {
        // 这条要在日志里看得见：确认部署时真的把变量带上了（重启后票据才不失效）。
        console.log('[zzz] 登录票据密钥来自 ZZZ_TICKET_KEY，服务重启后票据仍然有效');
        return candidate;
      }
    }
    console.warn('[zzz] ZZZ_TICKET_KEY 不是 32 字节（hex/base64），本次运行改用随机密钥');
  } else {
    console.warn('[zzz] 未配置 ZZZ_TICKET_KEY：登录票据在服务重启后失效，用户需要重新扫码');
  }
  return randomBytes(32);
}

/** 票据里真正要复活登录态所需的最小集合（不含账号资料以外的任何东西）。 */
export interface StoredLogin {
  /** 游戏 UID（`session.gameUid`，不是米游社账号 ID）。 */
  gameUid: string;
  nickname: string | null;
  avatar: string | null;
  /** 米游社 Cookie 头，取数时原样回放。 */
  cookie: string;
}

export function seal(subject: string, login: StoredLogin): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', KEY, iv);
  // AAD 绑定浏览器 token：票据被搬到别的会话里也解不开。
  cipher.setAAD(Buffer.from(subject));
  const body = JSON.stringify({ ...login, exp: Date.now() + TICKET_TTL_MS });
  const enc = Buffer.concat([cipher.update(body, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), enc.toString('base64url'), cipher.getAuthTag().toString('base64url')].join('.');
}

/** 解不开、过期、字段不全都当成「没有票据」，让调用方回退到扫码。 */
export function open(subject: string, ticket: string): StoredLogin | null {
  const parts = String(ticket ?? '').split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', KEY, Buffer.from(parts[1], 'base64url'));
    decipher.setAAD(Buffer.from(subject));
    decipher.setAuthTag(Buffer.from(parts[3], 'base64url'));
    const json = JSON.parse(Buffer.concat([
      decipher.update(Buffer.from(parts[2], 'base64url')), decipher.final(),
    ]).toString('utf8')) as Partial<StoredLogin> & { exp?: unknown };
    if (typeof json.exp !== 'number' || json.exp < Date.now()) return null;
    if (typeof json.gameUid !== 'string' || !/^\d+$/.test(json.gameUid)) return null;
    if (typeof json.cookie !== 'string' || !json.cookie) return null;
    return {
      gameUid: json.gameUid,
      nickname: typeof json.nickname === 'string' ? json.nickname : null,
      avatar: typeof json.avatar === 'string' ? json.avatar : null,
      cookie: json.cookie,
    };
  } catch {
    // 密钥换了（进程重启）、被篡改、AAD 不匹配都走这里。
    return null;
  }
}

