/**
 * 页面侧的采集适配器：把报表包的 `LoginAdapter` 契约接到本 App 的 MCP 工具上。
 *
 * 报表包只认三个方法（start / subscribe / getReport），**不认识 HTTP、SSE 或本 App 的
 * 工具名**。本地 Web 服务用 `createHttpAdapter` 走 SSE，这里换成轮询
 * `zzz_poll_run`：宿主只给了 `callTool`，没有长连接。
 *
 * 事件语义完全沿用执行内核：`events` 是 core-service 原样的 seq/type/data，
 * 报表包的 `ZzzStatsApp` 会再按 `seq` 去重。所以这里**不自己造阶段**，
 * 只在 run 结束时把「内核状态」翻译成组件认识的三条终止事件：done / error / cancelled。
 */
import type { LoginAdapter, LoginEvent, Report } from '@atian25/zzz-stats-report';
import type { PollPayload } from '../shared/schema.js';

/** 轮询间隔：一次采集 1~2 分钟，1.2 秒足够顺滑，也不会把宿主刷爆。 */
const POLL_MS = 1200;

/** 地址栏里那条数据的锚点：`#run=<runId>`。 */
const RUN_HASH = /(?:^|[#&])run=([A-Za-z0-9_-]{1,64})/;

export interface Client {
  callTool(args: { name: string; arguments: Record<string, unknown> }): Promise<unknown>;
}

function resultText(result: unknown): string {
  const content = (result as { content?: Array<{ type?: string; text?: string }> }).content ?? [];
  for (const item of content) if (typeof item?.text === 'string' && item.text.trim()) return item.text.trim();
  return '工具调用失败';
}

/** 统一走 `structuredContent`：业务失败（isError）一律抛出，由面板显示成可读错误。 */
export async function callTool<T>(client: Client, name: string, args: Record<string, unknown>): Promise<T> {
  const result = await client.callTool({ name, arguments: args });
  if ((result as { isError?: boolean }).isError) throw new Error(resultText(result));
  const structured = (result as { structuredContent?: unknown }).structuredContent;
  if (!structured || typeof structured !== 'object') throw new Error('宿主没有返回结构化结果');
  return structured as T;
}

/** 读地址栏里的 runId：带 `#run=` 打开时用它把这条档案找回来。 */
export function readHashRun(): string | null {
  const matched = RUN_HASH.exec(window.location.hash || '');
  return matched ? matched[1] : null;
}

/**
 * 把当前这条同步写进地址栏（或抹掉）。
 *
 * 宿主是沙箱 iframe 时 `history` 可能被限制，失败就静默跳过——功能不受影响，
 * 只是地址栏不带锚点。
 */
export function writeHashRun(runId: string | null): void {
  const next = runId ? `#run=${runId}` : '';
  if ((window.location.hash || '') === next) return;
  try {
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${next}`);
  } catch {
    // 沙箱里 replaceState 可能抛错：忽略，页面内的状态照旧。
  }
}

export function createToolAdapter(client: Client): LoginAdapter {
  return {
    /**
     * 带 `#run=` 打开时**不再新开一次扫码**：直接把这条 runId 交给组件，
     * 由 subscribe 重放它的进度/二维码（还在跑）或直接取报表（已完成）。
     */
    async start() {
      const resumed = readHashRun();
      if (resumed) return { runId: resumed };
      const started = await callTool<{ runId: string | null; message: string }>(client, 'zzz_start_scan', {});
      if (!started?.runId) throw new Error(started?.message || '没能开始这次同步');
      writeHashRun(started.runId);
      return { runId: started.runId };
    },

    subscribe(runId: string, onEvent: (event: LoginEvent) => void, onConnection?: (state: string) => void) {
      let alive = true;
      let seq = 0;
      let timer = 0;
      const schedule = () => { if (alive) timer = window.setTimeout(() => { void tick(); }, POLL_MS); };
      const tick = async () => {
        let snapshot: PollPayload;
        try {
          snapshot = await callTool<PollPayload>(client, 'zzz_poll_run', { runId, afterSeq: seq });
        } catch {
          if (!alive) return;
          // 工具调用本身失败（宿主重连/超时）不是采集失败：只提示线路在重连，继续轮询。
          onConnection?.('reconnecting');
          schedule();
          return;
        }
        if (!alive) return;
        onConnection?.('connected');
        for (const event of snapshot.events ?? []) {
          if (event.seq > seq) seq = event.seq;
          onEvent({ type: event.type, data: event.data });
        }
        if (snapshot.status === 'ready') { onEvent({ type: 'done', data: {} }); return; }
        if (snapshot.status === 'failed') { onEvent({ type: 'error', data: { message: snapshot.error || '同步失败，请重新开始' } }); return; }
        if (snapshot.status === 'cancelled') { onEvent({ type: 'cancelled', data: {} }); return; }
        if (snapshot.status === 'missing') {
          // 档案过期或不存在：地址栏那条锚点已经没意义，抹掉再报错。
          writeHashRun(null);
          onEvent({ type: 'error', data: { message: snapshot.error || '这次同步已结束，请重新开始' } });
          return;
        }
        schedule();
      };
      void tick();
      return () => { alive = false; window.clearTimeout(timer); };
    },

    async getReport(runId: string) {
      const data = await callTool<{ report: Record<string, unknown> }>(client, 'zzz_get_report', { runId });
      return data.report as unknown as Report;
    },
  };
}
