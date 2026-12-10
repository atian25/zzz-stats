/**
 * 采集 SDK 没有自带类型声明（它发布的是纯 .mjs）。
 * 这里只声明 App 用到的两个入口，参数/返回都按实际形状标注。
 */
declare module '@atian25/zzz-stats-sdk' {
  export interface CollectResult {
    files: Map<string, unknown>;
    meta: Record<string, unknown>;
    gameUid: string | null;
    nickname: string | null;
  }
  export function login(options: Record<string, unknown>): Promise<unknown>;
  export function collect(options: Record<string, unknown>): Promise<CollectResult>;
}
