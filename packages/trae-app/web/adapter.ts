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
/**
 * 单次轮询的超时。宿主的 `callTool` 没有取消口，卡住就永远不会 resolve——
 * 不设上限的表现是「二维码出现一次后一直转圈」，用户看不到任何错误。
 */
const POLL_TIMEOUT_MS = 12000;
/** 连续这么多次拉不到进度就认输，把错误摆到面板上，而不是无限转圈。 */
const MAX_FAILURES = 5;

/** 地址栏里那条数据的锚点：`#run=<runId>`。 */
const RUN_HASH = /(?:^|[#&])run=([A-Za-z0-9_-]{1,64})/;

/** 本次页面是否已经探活过地址栏锚点（见 `start()`）。 */
let probedResume = false;

/**
 * 把 `account` 事件里的头像改成本站点的同源代理地址。
 *
 * 两个硬约束叠在一起：
 *   1. 报表包的 `meAvatar` 只认 `^https?://`（截图里那颗裂图就是它拿到了 URL 却加载不了）；
 *   2. 宿主给 MCP App 页面的 CSP 只有 `'self' data: blob: <站点 origin>`，
 *      米游社的 `upload-bbs.miyoushe.com` 不在白名单里，加载必失败。
 * 服务端的 `/avatar?u=` 负责真正去取图（带域名白名单与体积上限），这里只把地址搬到自己域名下。
 * 绝对地址用 `document.baseURI` 拼：页面跑在 `trae-mcp-app://` 沙箱里，
 * 只有 `<base href="<origin>/">` 指向站点。
 */
function sameOriginAvatar(data: Record<string, unknown>): Record<string, unknown> {
  const avatar = data?.avatar;
  if (typeof avatar !== 'string' || !/^https?:\/\//.test(avatar)) return data;
  try {
    const proxied = new URL(`/avatar?u=${encodeURIComponent(avatar)}`, document.baseURI).href;
    return { ...data, avatar: proxied };
  } catch {
    return data;
  }
}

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
     *
     * 但先要确认这条锚点还活着：内核的 run 只在内存里留 30 分钟，
     * 拿一条已经过期的 runId 去订阅，用户看到的是「这次同步已结束」而不是新二维码，
     * 还得再点一次。这里探一次，过期就抹掉锚点、正常开新的一单。
     *
     * **同一个页面只探一次**：探活是一次完整的 MCP 往返（冷启动时尤其慢），
     * 而用户在这个页面里第二次点「重新同步」时，锚点必然是刚跑完的那条 ——
     * 再探一遍只会让「申请二维码…」多停几秒，没有任何收益。
     */
    async start() {
      const resumed = readHashRun();
      if (resumed && !probedResume) {
        probedResume = true;
        try {
          const snapshot = await callTool<PollPayload>(client, 'zzz_poll_run', { runId: resumed, afterSeq: 0 });
          if (snapshot.status !== 'missing') return { runId: resumed };
        } catch {
          // 查不到就按新的一单处理，不把用户卡在过期锚点上。
        }
        writeHashRun(null);
      }
      const started = await callTool<{ runId: string | null; message: string }>(client, 'zzz_start_scan', {});
      if (!started?.runId) throw new Error(started?.message || '没能开始这次同步');
      writeHashRun(started.runId);
      return { runId: started.runId };
    },

    subscribe(runId: string, onEvent: (event: LoginEvent) => void, onConnection?: (state: string) => void) {
      let alive = true;
      let seq = 0;
      let timer = 0;
      let failures = 0;
      let logged = 0;
      const schedule = () => { if (alive) timer = window.setTimeout(() => { void tick(); }, POLL_MS); };
      /*
       * 组件的事件处理抛错不能让轮询停摆：`tick` 里任何一个未捕获异常
       * 都会让这条 promise 静默 reject，后面没有人再 schedule。
       */
      const emit = (event: LoginEvent) => {
        try {
          onEvent(event);
        } catch (error) {
          if (logged++ < 3) console.error('[zzz-adapter] 事件处理失败', error);
        }
      };
      const failed = (error: unknown) => {
        failures += 1;
        // 控制台是宿主唯一的取证入口（`logs console` 能读到），失败前三笔各记一条。
        if (logged++ < 3) console.error('[zzz-adapter] 拉取进度失败', error);
        if (failures < MAX_FAILURES) {
          onConnection?.('reconnecting');
          schedule();
          return;
        }
        emit({ type: 'error', data: { message: '连不上宿主，请重新开始一次同步。' } });
      };
      const tick = async () => {
        let snapshot: PollPayload;
        let timeout = 0;
        try {
          snapshot = await Promise.race([
            callTool<PollPayload>(client, 'zzz_poll_run', { runId, afterSeq: seq }),
            new Promise<never>((_, reject) => {
              timeout = window.setTimeout(() => reject(new Error(`拉取进度超时（${POLL_TIMEOUT_MS}ms）`)), POLL_TIMEOUT_MS);
            }),
          ]);
        } catch (error) {
          if (!alive) return;
          failed(error);
          return;
        } finally {
          window.clearTimeout(timeout);
        }
        if (!alive) return;
        failures = 0;
        onConnection?.('connected');
        for (const event of snapshot.events ?? []) {
          if (event.seq > seq) seq = event.seq;
          // `seq` 必须带回去：组件按 `data.seq` 去重，丢了就会重放同一批事件。
          emit({ type: event.type, data: { ...sameOriginAvatar(event.data), seq: event.seq } });
        }
        if (snapshot.status === 'ready') { emit({ type: 'done', data: {} }); return; }
        if (snapshot.status === 'failed') { emit({ type: 'error', data: { message: snapshot.error || '同步失败，请重新开始' } }); return; }
        if (snapshot.status === 'cancelled') { emit({ type: 'cancelled', data: {} }); return; }
        if (snapshot.status === 'missing') {
          // 档案过期或不存在：地址栏那条锚点已经没意义，抹掉再报错。
          writeHashRun(null);
          emit({ type: 'error', data: { message: snapshot.error || '这次同步已结束，请重新开始' } });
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
