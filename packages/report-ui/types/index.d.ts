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
export function ZzzStatsApp(props: {
  adapter: LoginAdapter;
  onComplete?: (report: Report, context: { runId: string }) => void;
  renderReport?: (report: Report, context: { runId: string }) => ReactNode;
  /** Already-prepared report for the intro's 「看示例报表」button; never touches the adapter. */
  sampleReport?: Report | null;
  /** Data URL preview shown in the intro; purely illustrative, omitted means text-only. */
  introImage?: string | null;
}): ReactNode;
export function LoginPanel(props: Record<string, any>): ReactNode;
export function CollectionStatus(props: Record<string, any>): ReactNode;
export function createHttpAdapter(options?: Record<string, any>): LoginAdapter;
export default ZzzReport;
