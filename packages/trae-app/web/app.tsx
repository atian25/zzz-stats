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
import type { LoginAccount, LoginAgent, Report } from '@atian25/zzz-stats-report';
import { callTool, createHttpAdapter, restoreFromHost } from './adapter.js';
import type { Client } from './adapter.js';
import { readLastReport, saveLastReport } from './cache.js';
import { agentPool, demoReports } from './demo.js';

interface DemoEntry { key: string; label: string; report?: Report; src?: string }

/** 恢复出来的上一次同步：报表 + 账号身份（头像不在报表里，见 `web/cache.ts`）。 */
interface Restored { report: Report; account: LoginAccount | null }

/**
 * `client` 只在宿主里非空：它一出现就说明宿主桥接好了，恢复要等这一刻才能开始，
 * 所以这里收的是**值**而不是 getter（首帧是 null，桥接好之后重新渲染会带上它）。
 */
export function Root({ client }: { client: Client | null }) {
  const adapter = useMemo(() => createHttpAdapter(), []);
  /*
   * 上一次同步的结果：浏览器里从 IndexedDB 读回来，宿主里走 `zzz_resume` 让服务端还回来。
   *
   * 宿主 iframe 的 origin 是 `trae-mcp-app://<实例 id>`，每次刷新都会变，
   * localStorage / IndexedDB 全部清空——所以「刷新后数据还在」在宿主里只能靠账号侧恢复。
   * 报表在服务端只活 30 分钟，超过就回落到首屏示例，等用户重新同步。
   */
  const [restored, setRestored] = useState<Restored | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      /*
       * 宿主里**完全不碰 IndexedDB**（读和写都是）。origin 变了就意味着换了一个存储分区，
       * 上次写的那份既读不到、也删不掉，只会变成清不掉的孤儿数据；报表是 MB 级的，
       * 刷几次就能白占一大块磁盘。宿主里的恢复只认服务端那一份。
       */
      if (client) {
        const state = await restoreFromHost(client);
        if (!alive || !state) return;
        if (state.status === 'ready') {
          try {
            const report = await adapter.getReport(state.runId);
            if (alive) setRestored({ report, account: state.account });
          } catch (error) {
            console.warn('[zzz] 取回上一次的报表失败', error);
          }
        }
        // 还在扫码 / 已失败时没有可展示的档案：面板本来就会从头开始。
        return;
      }
      const entry = await readLastReport();
      if (!alive || !entry) return;
      setRestored({ report: entry.report as Report, account: entry.account ?? null });
    })();
    return () => { alive = false; };
  }, [client, adapter]);
  /*
   * 采集完成：浏览器里把档案与账号身份写进 IndexedDB；宿主里把它挂到 TRAE 账号上，
   * bot 才能在对话里查这份摘要。
   *
   * 这里不需要再判断「是不是本页面发起的」：能走到 done 的 run 一定来自本页的
   * `start()`（`#run=` 分享链接已经删掉，恢复出来的档案走 `initialReport` 而不是
   * onComplete）。
   */
  const onComplete = useCallback((report: Report, info: { runId: string; account?: LoginAccount | null }) => {
    /*
     * 本地缓存只在浏览器里写：宿主 iframe 的 origin 每次刷新都会换，
     * 写进去的副本下次读不到也删不掉（孤儿数据），所以宿主里只留服务端那一份。
     */
    if (!client) {
      void saveLastReport(info.runId, report, info.account ?? null);
      return;
    }
    void callTool(client, 'zzz_attach_run', { runId: info.runId }).catch((error) => {
      console.warn('[zzz] 把这次档案挂到 TRAE 账号失败', error);
    });
  }, [client]);
  /*
   * 首屏示例只在「还没有恢复出自己那份」时出现；恢复出来的档案走 `initialReport`，
   * 不再伪装成示例——示例态没有账号身份，顶部就看不到绳匠头像。
   */
  const demo = (demoReports as unknown as DemoEntry[])[0] ?? null;
  return (
    <ZzzStatsApp
      adapter={adapter}
      onComplete={onComplete}
      initialReport={restored?.report ?? null}
      initialAccount={restored?.account ?? null}
      sampleReport={demo?.report ?? null}
      demoImages={demo ? [demo] : null}
      agentPool={agentPool as unknown as LoginAgent[]}
    />
  );
}
