/**
 * 绝区零调频档案 —— 服务端入口。
 *
 * 三层：
 *   - 页面侧：`routes` 挂的同源 HTTP 接口（`server/browser.ts`），宿主内外完全一致；
 *   - 对话侧：`zzz_query_run` / `zzz_get_summary` / `zzz_cancel_run`（读 TRAE 账号身份）；
 *   - 桥接：`zzz_attach_run`，宿主内的页面采集完成后把 run 挂到 TRAE 账号，
 *     让「登录（扫码）完再对话」这条链路成立。
 *
 * 「发起 / 扫码 / 取消」只认当前请求里已验证的 `subject`，**从不接受参数里的 userId**。
 * 例外是**已完成的报表**：`#run=<runId>` 是分享链接，任何人打开都能看那一份
 * （见 `runs.sharedPoll()` / `runs.sharedReport()`）；扫码中的二维码与进度仍然只给本人。
 * 没有身份就直接拒绝：抽卡记录属于个人数据，匿名请求只能看到初始状态。
 */
import { defineApp } from '@byted-trae/trae-app-kit';
import type { AppToolContext } from '@byted-trae/trae-app-kit';
import { z } from 'zod';
import {
  attachOutput, cancelOutput, initial, progressOutput, resumeOutput, startOutput, stateSchema, summaryOutput,
} from '../shared/schema.js';
import type { AppState } from '../shared/schema.js';
import * as runs from '../src/runs.js';
import { mountBrowserChannel } from './browser.js';
// 由 `scripts/sync-assets.mjs` 生成：图标 PNG 的 base64，构建期内联（发布包不含 node_modules）。
import { iconBytes } from '../src/vendor/icon-bytes.js';

function subjectOf(context: { readonly subject?: string }): string {
  if (!context.subject) throw new Error('需要先登录 TRAE 账号：抽卡记录只对本人可见。');
  return context.subject;
}

/** 主状态落一次账号存储，供 `read_state`（应用星球入口）恢复上次结果。写失败不影响主流程。 */
async function persist(context: AppToolContext<AppState>, state: AppState): Promise<void> {
  try {
    await context.storage.save(state);
  } catch {
    // 账号存储不可写（例如还没有持久目录）时，面板照样能用，只是重开后回到初始态。
  }
}

const runIdInput = z.object({ runId: z.string().min(1).max(64).optional() });

/**
 * 解析要读哪一条 run：显式 `runId` 优先，没给就用这个账号最近一次同步。
 *
 * 「扫码完再对话」时模型手上没有 runId，让它去猜或去问用户都很别扭，
 * 所以这里直接落到最近一次（`zzz_attach_run` 会把刚采集完的那条记到账号上）。
 */
async function resolveRunId(subject: string, input: { runId?: string | undefined }): Promise<string> {
  if (input.runId) return String(input.runId);
  const latest = await runs.resume(subject);
  if (!latest) throw new Error('还没有可查询的调频档案：请先在应用面板里扫码同步一次。');
  return latest.runId;
}

export default defineApp({
  name: 'trae-app',
  version: '0.1.0',
  state: stateSchema,
  initial,
  message: (state) => {
    if (state.status === 'scanning') return '正在同步调频记录：请在应用面板里用米游社 App 扫码授权。';
    if (state.status === 'ready') return `${state.nickname ?? '绳匠'}的调频档案已就绪。`;
    if (state.status === 'failed') return '上一次同步没有成功，可以重新发起。';
    return '还没有同步过调频记录。';
  },
  ui: {
    title: '绝区零调频档案',
    /*
     * 头像必须走**精确域名的 CSP 白名单**，两边同时卡：
     *   - 报表包的 `meAvatar` 只认 `https://<host>.(mihoyo|miyoushe|hoyoverse).com/`，
     *     同源地址与 data: 都会被它丢掉（表现为退回昵称首字）；
     *   - 宿主默认 `img-src` 只有 `'self' data: blob: <站点 origin>`，米游社 CDN 会变破图。
     *
     * **必须是精确 host，不能写 `https://*.mihoyo.com`**：通配写法会被策略引擎判成
     * `policy_denied`，应用直接打不开（v9 事故，客户端 `renderer.log` 有记录）。
     * 图标走同源路由（`routes`），不受这条约束。
     *
     * `connectDomains` 放的是站点自己的入口域名：页面（宿主里的 iframe 与浏览器）
     * 都直接 fetch 同源的 `/zzz/*`。iframe 的 `'self'` 未必等于站点 origin，
     * 所以把入口 origin 显式列进去；**换域名时这里要同步改**。
     */
    meta: {
      ui: {
        prefersBorder: true,
        csp: {
          connectDomains: ['https://zzz-stats.traesite.cn'],
          resourceDomains: [
            'https://upload-bbs.miyoushe.com',
            'https://act-webstatic.mihoyo.com',
          ],
        },
      },
    },
  },
  setup(runtime) {
    runs.startReaper();
    runtime.onClose(() => { void runs.dispose(); });
  },
  /*
   * 图标同源路由：报表里的 `icons` 值是 `/icons/<dir>/<id>.png`，二进制由这里出。
   *
   * 为什么不直接让页面加载米哈游 CDN 的图标：宿主给 MCP App 页面的 CSP 只有
   * `img-src 'self' data: blob: <站点 origin>`，CDN 会被整批拦成破图。
   * 头像那条路不一样：报表包只认米哈游家族的 https 地址（同源地址会被它丢掉），
   * 所以头像走的是 `ui.meta.ui.csp.resourceDomains` 里的**精确域名白名单**（见上面的 `ui`）。
   *
   * `/icons/...` 能落到站点 origin，是因为 runtime 给 mcp-app.html 注入了 `<base href="<origin>/">`。
   * 路径不拼文件：`dir` + 纯数字 `id` 直接查构建期内联的那张表，查不到就是 404。
   */
  routes(app) {
    /*
     * 页面通道与图标路由都挂在同源上：宿主里的 iframe 和浏览器打开的是同一份 API，
     * 不再有「宿主通道 / 浏览器预览」两套实现。
     */
    mountBrowserChannel(app);
    app.get('/icons/:dir/:file', (req, res) => {
      const id = String(req.params.file ?? '').replace(/\.png$/, '');
      const key = `${req.params.dir}/${id}`;
      if (!Object.prototype.hasOwnProperty.call(iconBytes, key)) { res.status(404).end(); return; }
      res.set('Cache-Control', 'public, max-age=31536000, immutable');
      res.type('png').send(Buffer.from(iconBytes[key], 'base64'));
    });
  },
  tools: {
    zzz_start_scan: {
      description:
        '打开应用面板，让用户用米游社 App 扫码同步《绝区零》调频记录（抽卡记录）。'
        + '扫码与采集都在面板里完成（Node 服务自己的页面通道），本工具不创建采集任务，立即返回；'
        + '用户同步完之后用 zzz_get_summary 读取统计摘要。'
        + '同一浏览器在票据有效期内会复用登录态，不必每次扫码。',
      input: z.object({}),
      output: startOutput,
      visibility: ['model', 'app'],
      ui: true,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      message: (result) => String(result.message ?? ''),
      async run(_input, context) {
        subjectOf(context); // 仍要求登录：这条工具只对已登录账号开放
        return {
          runId: null,
          message: '已打开应用面板：点「开启专属调频档案」，用米游社 App 扫码授权。同步完成后就能在对话里问我这次的统计结果。',
        };
      },
    },

    zzz_query_run: {
      description: '查询同步现在到哪一步了（不含二维码与明细）。status 为 ready 时说明数据已可取；不带 runId 时读最近一次同步。',
      input: runIdInput,
      output: progressOutput,
      visibility: ['model', 'app'],
      annotations: { readOnlyHint: true },
      message: (result) => {
        const status = String(result.status ?? '');
        const stage = String(result.stage ?? '');
        if (status === 'ready') return `同步完成，可以读取摘要或报表了${result.nickname ? `（${result.nickname}）` : ''}。`;
        if (status === 'running') return `还在同步：${stage || '正在处理'}。请提醒用户在应用面板里扫码授权。`;
        if (status === 'missing') return '这次同步已结束或不存在，请重新发起。';
        return `同步失败：${String(result.error ?? '未知错误')}`;
      },
      async run(input, context) {
        const subject = subjectOf(context);
        return runs.progress(subject, await resolveRunId(subject, input));
      },
    },

    zzz_get_summary: {
      description:
        '读取已完成同步的文字摘要：总抽数、出金次数、不歪率、每 UP 平均抽数、各频道概况与最近出金。'
        + '用于在对话里回答用户问题；不带 runId 时读最近一次同步。需要完整报表请让用户看应用面板。',
      input: runIdInput,
      output: summaryOutput,
      visibility: ['model', 'app'],
      annotations: { readOnlyHint: true },
      message: (result) => String(result.summary ?? ''),
      async run(input, context) {
        const subject = subjectOf(context);
        const report = await runs.reportOf(subject, await resolveRunId(subject, input));
        return { summary: runs.summarize(report) };
      },
    },

    /*
     * 宿主里的页面刷新后调这个：把上一次同步的 run、页面会话 token、登录票据与账号身份还回去。
     *
     * 为什么必须走账号侧：iframe 的 origin 是 `trae-mcp-app://<实例 id>`，每次刷新都会换，
     * localStorage / IndexedDB / `#run=` 全部随之清空。只有服务端（按 TRAE 账号）还记得。
     * 页面拿到同一个 token 后，`/zzz/*` 上的身份、登录态、归属就都对上了；
     * `account` 让顶部的绳匠格直接回到已绑定态（头像不在报表里，只能在这里给）。
     */
    zzz_resume: {
      description: '恢复上一次同步：把最近那条 run 与页面会话身份还给应用页面（仅应用页面调用，供刷新后续上）。',
      input: z.object({}),
      output: resumeOutput,
      visibility: ['app'],
      annotations: { readOnlyHint: true },
      message: (result) => (result.runId ? '已恢复上一次同步。' : '没有可以恢复的同步。'),
      async run(_input, context) {
        const restored = await runs.restore(subjectOf(context));
        if (!restored) return { runId: null, status: 'missing' as const, nickname: null, session: null, ticket: null, account: null };
        return restored;
      },
    },

    /*
     * 页面采集用的是浏览器 cookie 身份（匿名也能扫码），对话侧只能用 TRAE 账号身份读。
     * 宿主里的页面在采集完成后调一次，把这份档案挂到当前账号上，
     * 「登录（扫码）完再对话」才成立。只在应用页面里可见，模型不调用。
     */
    zzz_attach_run: {
      description: '把应用面板里刚完成的同步挂到当前 TRAE 账号，之后就能在对话里查询摘要（仅应用页面调用）。',
      input: z.object({ runId: z.string().min(1).max(64) }),
      output: attachOutput,
      visibility: ['app'],
      annotations: { readOnlyHint: false, destructiveHint: false },
      message: (result) => String(result.message ?? ''),
      async run(input, context) {
        const subject = subjectOf(context);
        const result = await runs.attach(subject, String(input.runId));
        if (result.ok) await persist(context, { status: 'ready', runId: String(input.runId), nickname: result.nickname });
        return result;
      },
    },

    zzz_cancel_run: {
      description: '取消一次正在进行的同步（用户点「重新开始」或明确要求停止时调用）。',
      input: runIdInput,
      output: cancelOutput,
      visibility: ['model', 'app'],
      annotations: { readOnlyHint: false, destructiveHint: false },
      message: (result) => String(result.message ?? ''),
      async run(input, context) {
        const subject = subjectOf(context);
        return runs.cancel(subject, await resolveRunId(subject, input));
      },
    },
  },
});
