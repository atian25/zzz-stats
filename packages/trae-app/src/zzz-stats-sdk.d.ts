/**
 * 采集 SDK 没有自带类型声明（它发布的是纯 .mjs）。
 * 这里只声明 App 用到的入口，参数/返回都按实际形状标注。
 */
declare module '@atian25/zzz-stats-sdk' {
  export interface CollectResult {
    files: Map<string, unknown>;
    meta: Record<string, unknown>;
    gameUid: string | null;
    nickname: string | null;
  }
  /** `login()` 返回的 node 会话；`cookieHeader` 是原样回放的 Cookie 串。 */
  export interface NodeSession {
    channel: 'node';
    gameUid: string;
    nickname: string | null;
    avatar: string | null;
    region: string;
    cookieHeader: string;
    close: () => Promise<void>;
  }
  export function login(options: Record<string, unknown>): Promise<NodeSession>;
  export function collect(options: Record<string, unknown>): Promise<CollectResult>;
  /** 用已保存的 Cookie 重建会话（进程重启后复用登录态）。 */
  export function restoreSession(fields: {
    gameUid: string;
    cookieHeader: string;
    nickname?: string | null;
    avatar?: string | null;
    accountId?: string | null;
    region?: string;
  }): NodeSession;
}
