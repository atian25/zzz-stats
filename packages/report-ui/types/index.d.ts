import type { ReactNode } from 'react';
export type Files = Record<string, unknown> | Map<string, unknown>;
export interface Report {
  schema: string;
  meta: { nickname?: string; uid?: string; synthetic?: boolean; [key: string]: unknown };
  config: Record<string, any>;
  charts: any[];
  channels: any[];
  charSummary: any[];
  versionFilters: string[];
  icons: Record<string, string>;
  [key: string]: any;
}
export interface ZzzReportProps {
  report: Report;
  initialPrivacy?: 0 | 1 | 2;
  onPrivacyChange?: (privacy: 0 | 1 | 2) => void;
  onTitleChange?: (title: string) => void;
  /** Extra low-frequency controls rendered at the right end of the title row. */
  actions?: ReactNode;
}
export function ZzzReport(props: ZzzReportProps): ReactNode;
export interface LoginEvent { type: string; data: { seq?: number; [key: string]: any } }
export interface LoginAdapter {
  start(options?: { signal?: AbortSignal }): Promise<{ runId: string }>;
  subscribe(runId: string, onEvent: (event: LoginEvent) => void, onConnection?: (state: string) => void): () => void;
  getReport(runId: string, options?: { signal?: AbortSignal }): Promise<Report>;
}
export interface LoginDemoEntry {
  key: string;
  label: string;
  /** Prepared report rendered by the same component as the real archive. */
  report?: Report;
  /** Fallback screenshot when no report is available. */
  src?: string;
}
export interface LoginAgent {
  name: string;
  greeting: string;
  lines: string[];
  /** Image URL or data URL; the component never fetches anything else. */
  icon: string;
  theme?: string;
  /** 扫码态文案：邀请语 + 收尾句，缺省时用通用邀请。 */
  invite?: { greeting: string; line: string };
}
export interface LoginUrlState {
  read(): string;
  write(view: string): void;
  subscribe(handler: (view: string) => void): () => void;
}
/** 采集到 / 恢复回来的账号身份（昵称、游戏 UID、米游社头像）。 */
export interface LoginAccount {
  nickname?: string | null;
  uid?: string | null;
  /** 米哈游 CDN 的 https 地址；其它域名会被组件丢弃（退回昵称首字）。 */
  avatar?: string | null;
}
export function ZzzStatsApp(props: {
  adapter: LoginAdapter;
  onComplete?: (report: Report, context: { runId: string; account?: LoginAccount | null }) => void;
  renderReport?: (report: Report, context: { runId: string }) => ReactNode;
  /** Already-prepared report shown by the intro's sample entry; never touches the adapter. */
  sampleReport?: Report | null;
  /**
   * 上一次同步的档案（服务端 resume 或本地缓存）：首帧就是「已解锁」，
   * 不再退回示例，也不会再出现一个空着的关联入口。
   */
  initialReport?: Report | null;
  /** 与 initialReport 配套的账号身份，顶部绳匠格的昵称与头像靠它还原。 */
  initialAccount?: LoginAccount | null;
  /** Sample archive tabs rendered inside the landing page. */
  demoImages?: LoginDemoEntry[] | null;
  /** Rotating greeters; purely illustrative. */
  agentPool?: LoginAgent[] | null;
  /** Lets the host mirror the view into its own URL. The component never touches history. */
  urlState?: LoginUrlState;
}): ReactNode;
export function LoginPanel(props: Record<string, any>): ReactNode;
export function CollectionStatus(props: Record<string, any>): ReactNode;
export function createHttpAdapter(options?: Record<string, any>): LoginAdapter;
export default ZzzReport;
