/**
 * 应用页面 = 报表包的 `ZzzStatsApp` + 同源 HTTP 适配器。
 *
 * 这里**不自己画首屏**：本地 Web 服务、DSH 与这个 App 看到的是同一套组件与口径，
 * 界面长什么样由报表包决定，换皮肤只需升级依赖。
 *
 * 采集链路只有一条（`/zzz/*`），宿主内外一致。宿主里额外做一件事：
 * 采集完成后把这条 run 挂到 TRAE 账号上，bot 才能在对话里查这份摘要。
 * 浏览器里没有 MCP 客户端，这一步自然跳过——报表本来就在页面上。
 *
 * 首屏示例档案与代理人来自构建期生成的 `demo.ts`（`fixtures/` 的脱敏数据 +
 * 包内 `assets/intro/agents` 的立绘），所以不扫码也能看到完整档案。
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ZzzStatsApp } from '@atian25/zzz-stats-report';
import type { LoginAgent, Report } from '@atian25/zzz-stats-report';
import { callTool, createHttpAdapter, startedHere } from './adapter.js';
import type { Client } from './adapter.js';
import { readLastReport, saveLastReport } from './cache.js';
import { agentPool, demoReports } from './demo.js';

interface DemoEntry { key: string; label: string; report?: Report; src?: string }

export function Root({ client }: { client: () => Client | null }) {
  const adapter = useMemo(() => createHttpAdapter(), []);
  /*
   * 上一次同步的结果从 IndexedDB 读回来，作为一个「上次同步」档案挂在首屏。
   * 报表只在服务端内存里活 30 分钟，刷新或实例重启后就取不到了；
   * 存本地才能做到「刷新页面数据还在」。
   */
  const [cached, setCached] = useState<DemoEntry | null>(null);
  useEffect(() => {
    let alive = true;
    void readLastReport().then((entry) => {
      if (!alive || !entry) return;
      setCached({ key: 'last', label: '上次同步', report: entry.report as Report });
    });
    return () => { alive = false; };
  }, []);
  /*
   * 只有「这个页面真的发起过」的那条 run 才挂到账号上：
   * 用分享链接打开别人那份报表时也会走 done → onComplete，
   * 那时去 attach 等于把别人的档案挪到自己名下（虽然能看的内容没变，但不该发生）。
   */
  const onComplete = useCallback((report: Report, info: { runId: string }) => {
    void saveLastReport(info.runId, report);
    const current = client();
    if (!current || !startedHere(info.runId)) return;
    void callTool(current, 'zzz_attach_run', { runId: info.runId }).catch((error) => {
      console.warn('[zzz] 把这次档案挂到 TRAE 账号失败', error);
    });
  }, [client]);
  const demos = useMemo(() => {
    const list = demoReports as unknown as DemoEntry[];
    /*
     * 已经有自己的档案时就不再摆示例：首屏直接是他上次同步的那份，
     * 标签页也只剩这一个（示例只在从没同步过时才有意义）。
     */
    return cached ? [cached] : list.slice(0, 1);
  }, [cached]);
  return (
    <ZzzStatsApp
      adapter={adapter}
      onComplete={onComplete}
      sampleReport={(cached?.report ?? (demoReports as unknown as DemoEntry[])[0]?.report) ?? null}
      demoImages={demos}
      agentPool={agentPool as unknown as LoginAgent[]}
    />
  );
}
