/**
 * 应用页面 = 报表包的 `ZzzStatsApp` + 一个把 MCP 工具接成 `LoginAdapter` 的适配器。
 *
 * 这里**不自己画首屏**：本地 Web 服务、DSH 与这个 App 看到的是同一套组件与口径，
 * 界面长什么样由报表包决定，换皮肤只需升级依赖。
 *
 * 首屏示例档案与代理人来自构建期生成的 `demo.ts`（`fixtures/` 的脱敏数据 +
 * 包内 `assets/intro/agents` 的立绘），所以不扫码也能看到完整档案。
 */
import { useMemo } from 'react';
import { ZzzStatsApp } from '@atian25/zzz-stats-report';
import type { LoginAgent, Report } from '@atian25/zzz-stats-report';
import { createToolAdapter } from './adapter.js';
import type { Client } from './adapter.js';
import { agentPool, demoReports } from './demo.js';

export function Root({ client }: { client: () => Client | null }) {
  const current = client();
  const adapter = useMemo(() => (current ? createToolAdapter(current) : null), [current]);
  if (!adapter) return <p className="zzz-hint">正在连接宿主…</p>;
  const demos = demoReports as unknown as Array<{ key: string; label: string; report: Report }>;
  return (
    <ZzzStatsApp
      adapter={adapter}
      sampleReport={demos[0]?.report ?? null}
      demoImages={demos}
      agentPool={agentPool as unknown as LoginAgent[]}
    />
  );
}
