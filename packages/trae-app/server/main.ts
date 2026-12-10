/**
 * 绝区零调频档案 —— 服务端入口。
 *
 * 两层：
 *   - 模型侧：`zzz_start_scan` / `zzz_query_run` / `zzz_get_summary` / `zzz_cancel_run`
 *   - 页面侧：`zzz_poll_run` / `zzz_get_report`（二维码与完整报表只走这一侧）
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
  cancelOutput, initial, pollOutput, progressOutput, reportOutput, startOutput, stateSchema, summaryOutput,
} from '../shared/schema.js';
import type { AppState } from '../shared/schema.js';
import * as runs from '../src/runs.js';
// 由 `scripts/sync-assets.mjs` 生成：图标 PNG 的 base64，构建期内联（发布包不含 node_modules）。
import { iconBytes } from '../src/vendor/icon-bytes.js';

/** 头像代理的白名单：只认米哈游家族的 https 域名（见 `/avatar` 路由）。 */
const AVATAR_HOSTS = ['mihoyo.com', 'miyoushe.com', 'hoyoverse.com'];
/** 头像上限 1 MB：正常 96×96 的图只有几十 KB，超了就是上游异常。 */
const AVATAR_MAX_BYTES = 1024 * 1024;
/** 头像按 URL 缓存在进程内存里：同一次会话会反复渲染这张卡。 */
const avatarCache = new Map<string, { type: string; bytes: Buffer }>();

/** 校验头像地址：https + 白名单域名 + 不是内网地址（SSRF 边界）。 */
function parseAvatarUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  const host = url.hostname.toLowerCase();
  if (!AVATAR_HOSTS.some((suffix) => host === suffix || host.endsWith(`.${suffix}`))) return null;
  return url.href;
}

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

const runIdInput = z.object({ runId: z.string().min(1).max(64) });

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
  ui: { title: '绝区零调频档案' },
  setup(runtime) {
    runs.startReaper();
    runtime.onClose(() => { void runs.dispose(); });
  },
  /*
   * 图标同源路由：报表里的 `icons` 值是 `/icons/<dir>/<id>.png`，二进制由这里出。
   *
   * 为什么不直接让页面加载米哈游 CDN 的图标：宿主给 MCP App 页面的 CSP 只有
   * `img-src 'self' data: blob: <站点 origin>`，CDN 会被整批拦成破图；
   * 而想在 `ui.meta.ui.csp.resourceDomains` 里加白名单，会被客户的策略引擎判成
   * `policy_denied`（`reason: load`），应用**直接打不开**——客户端日志实测过。
   * 宿主默认白名单里本来就含站点 origin，所以走自己的路由最稳。
   *
   * `/icons/...` 能落到站点 origin，是因为 runtime 给 mcp-app.html 注入了 `<base href="<origin>/">`。
   * 路径不拼文件：`dir` + 纯数字 `id` 直接查构建期内联的那张表，查不到就是 404。
   */
  routes(app) {
    app.get('/icons/:dir/:file', (req, res) => {
      const id = String(req.params.file ?? '').replace(/\.png$/, '');
      const key = `${req.params.dir}/${id}`;
      if (!Object.prototype.hasOwnProperty.call(iconBytes, key)) { res.status(404).end(); return; }
      res.set('Cache-Control', 'public, max-age=31536000, immutable');
      res.type('png').send(Buffer.from(iconBytes[key], 'base64'));
    });

    /*
     * 绳匠头像的同源代理：`GET /avatar?u=<encodeURIComponent(原始地址)>`。
     *
     * 为什么要代理：报表包里的 `meAvatar` 只认 `^https?://`（不认 data:），而米游社头像在
     * `upload-bbs.miyoushe.com`，正好被同一个 CSP 拦成破图（截图里那颗裂图）。
     * 代理到自己域名后就是 `'self'`/站点 origin，天然在白名单里。
     *
     * 这是**取出站图片的入口**，必须按 SSRF 处理：只放行米哈游家族的 https 域名，
     * 只接受图片响应、限制体积、超时就放弃；失败一律 404（页面会退成昵称首字）。
     */
    app.get('/avatar', (req, res) => {
      const raw = String(req.query.u ?? '');
      const send = async () => {
        const target = parseAvatarUrl(raw);
        if (!target) { res.status(404).end(); return; }
        const hit = avatarCache.get(target);
        if (hit) { res.set('Cache-Control', 'public, max-age=86400').type(hit.type).send(hit.bytes); return; }
        try {
          const upstream = await fetch(target, { signal: AbortSignal.timeout(8000), redirect: 'follow' });
          const type = String(upstream.headers.get('content-type') ?? '');
          if (!upstream.ok || !type.startsWith('image/')) { res.status(404).end(); return; }
          const bytes = Buffer.from(await upstream.arrayBuffer());
          if (bytes.byteLength === 0 || bytes.byteLength > AVATAR_MAX_BYTES) { res.status(404).end(); return; }
          if (avatarCache.size > 64) avatarCache.clear();
          avatarCache.set(target, { type, bytes });
          res.set('Cache-Control', 'public, max-age=86400').type(type).send(bytes);
        } catch {
          res.status(404).end();
        }
      };
      void send();
    });
  },
  tools: {
    zzz_start_scan: {
      description:
        '开始同步用户的《绝区零》调频记录（抽卡记录）。会打开应用面板并展示二维码，'
        + '用户用米游社 App 扫码授权后自动取数。立即返回 runId，不要等待采集完成；'
        + '之后用 zzz_query_run 查询进度，用 zzz_get_summary 读取统计摘要。'
        + '每次同步都需要用户重新扫码。',
      input: z.object({}),
      output: startOutput,
      visibility: ['model', 'app'],
      ui: true,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      message: (result) => String(result.message ?? ''),
      async run(_input, context) {
        const subject = subjectOf(context);
        const started = await runs.start(subject);
        if (started.runId) await persist(context, { status: 'scanning', runId: started.runId, nickname: null });
        return started;
      },
    },

    zzz_poll_run: {
      description: '读取一次同步的增量进度与二维码（仅应用页面调用）。',
      input: z.object({ runId: z.string().min(1).max(64), afterSeq: z.number().int().min(0).default(0) }),
      output: pollOutput,
      visibility: ['app'],
      annotations: { readOnlyHint: true },
      async run(input, context) {
        const subject = subjectOf(context);
        const snapshot = await runs.poll(subject, String(input.runId), Number(input.afterSeq ?? 0));
        /*
         * 只有本人轮询才写账号存储：分享链接的访客不能把别人那条 run 的
         * runId / 昵称写进自己的状态里（否则他下次打开会看到「上一条是别人的」）。
         */
        if (snapshot.owner && snapshot.status !== 'missing' && runs.noteStatus(subject, snapshot.status)) {
          const status = snapshot.status === 'running' ? 'scanning' : snapshot.status === 'ready' ? 'ready' : 'failed';
          await persist(context, {
            status,
            runId: snapshot.status === 'running' ? snapshot.runId : null,
            nickname: snapshot.nickname,
          });
        }
        return snapshot;
      },
    },

    zzz_query_run: {
      description: '查询一次同步现在到哪一步了（不含二维码与明细）。status 为 ready 时说明数据已可取。',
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
        return runs.progress(subject, String(input.runId));
      },
    },

    zzz_get_summary: {
      description:
        '读取已完成同步的文字摘要：总抽数、出金次数、不歪率、每 UP 平均抽数、各频道概况与最近出金。'
        + '用于在对话里回答用户问题；需要完整报表请让用户看应用面板。',
      input: runIdInput,
      output: summaryOutput,
      visibility: ['model', 'app'],
      annotations: { readOnlyHint: true },
      message: (result) => String(result.summary ?? ''),
      async run(input, context) {
        const subject = subjectOf(context);
        const report = await runs.reportOf(subject, String(input.runId));
        return { summary: runs.summarize(report) };
      },
    },

    zzz_get_report: {
      description: '读取完整报表数据供页面渲染（仅应用页面调用）。带分享链接打开时读的是别人的那一份，不做归属校验。',
      input: runIdInput,
      output: reportOutput,
      visibility: ['app'],
      annotations: { readOnlyHint: true },
      async run(input, context) {
        subjectOf(context); // 仍要求登录：匿名请求不读任何 run
        return { report: await runs.sharedReport(String(input.runId)) };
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
        return runs.cancel(subject, String(input.runId));
      },
    },
  },
});
