#!/usr/bin/env node
/**
 * zzz-stats 本地 Web 服务 —— 在浏览器里走完「扫码 → 取数 → 出报表」。
 *
 *   node packages/server/serve.mjs            # 默认 0.0.0.0:3000
 *   node packages/server/serve.mjs --port 8080
 *
 * 打开页面 → 点「开始扫码」→ 页面上出现二维码 → 米游社 App 扫码确认
 * → SSE 实时推进度 → 取完数在内存里构建 → 自动跳到 /report?runId=… 看报表。
 *
 * ## 它是「多人同时用」的服务，不是单人玩具
 *
 * 每次点「开始扫码」创建一个**独立的 run**：自己的二维码、自己的 SSE 流、
 * 自己的进度、自己的报表。run 与 run 之间没有任何共享状态，也互相看不到对方的信息。
 *
 * 上一版是全局单例 `currentRun`，第二个人点开始会把第一个人的扫码顶掉
 * （启动新 run 时 cancel 前一个）—— 多人用会直接串台。这一版删除那个设计：
 *
 *   - 所有按 run 取数据的地方都必须带 runId：`/api/events?runId=`、`/report?runId=`
 *   - run 之间不共享任何可变状态；run 表只是「按 id 查表」，不参与流程判断
 *   - 有并发上限（`--max-runs`，默认 8），超了返回 503 + 明确文案，而不是把别人的顶掉
 *
 * **run 表与采集流程本身不在这里**，在 `packages/core-service`（TRAE App 也用同一套）。
 * 本文件是第四个外壳：解析参数、接 HTTP/SSE、决定报表怎么渲染，别的都不做。
 *
 * ## 报表**不落盘**
 *
 * 采集拿到的 files 直接留在内存里，`/report?runId=` 每次请求拿它现渲染。
 * 理由：这个服务的产物是「当场看一次」，不是「归档到磁盘」；
 * 而且多人同时用时，落盘会让他们互相覆盖（昵称可能相同，账号目录就是同一个）。
 *
 * 需要落盘归档时用两个 CLI（`collect.mjs` / `build-report.mjs`），那是另一套语义：
 * 一个账号一个目录、数据 + 报表放一起、可以拷走部署。
 *
 * run 结束（成功/失败/被回收）后内存里的 files 与 html 一起释放；
 * 结束的 run 只保留一小段时间与少量事件，供「刚跑完那一瞬间的刷新」重放。
 *
 * ## 前端与后端同目录
 *
 * `index.html` / `app.js` / `style.css` 就放在本文件旁边（`packages/server/`）——
 * 它们只服务这一个进程，不像报表模板那样要随 skill 分发，所以不塞进 `assets/`。
 *
 * 背景示例图用**仓库根**的 `docs/preview.png`（README 那张报表预览），
 * 由这里按 `/assets/preview.png` 提供。它在 skill 之外，**skill 单独安装时不存在**，
 * 所以启动时探一次：没有就回 204 并在横幅里说明，见 `HAS_PREVIEW`。
 *
 * ## 凭据不进日志
 *
 * 二维码 ticket、Cookie 头、set-cookie 的内容**一律不进控制台、不进 SSE**。
 * 页面上只出现一张二维码图片（base64 data URL）—— 它就是登录码本身，
 * 显示在用户自己的屏幕上才是目的。`redact()` 是最后一道闸。
 *
 * ## 0.0.0.0 的含义
 *
 * 监听 0.0.0.0 是为了让手机能用局域网 IP 打开。代价是**同一局域网内谁都能打开这个页面
 * 并发起一次登录流程**。启动横幅会打一行提醒。多人版上线后这一点更需要注意：
 * 现在是真的能同时跑多份，不是「开了个页面看看」。
 */

import { createServer } from 'node:http';
import { createReadStream, existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { networkInterfaces } from 'node:os';
import { createHash } from 'node:crypto';
/* 采集层在 packages/sdk；运行编排在 packages/core-service；报表渲染在 report-ui。
 * 三个出口各管一段，别混：本文件是「第四个外壳」，只做接线。 */
import { login, collect } from '@atian25/zzz-stats-sdk';
import { createRunService, createSessionStore, redact } from '@atian25/zzz-stats-core-service';
import { buildReport, buildLoginPage, prepareReport, ICONS_DIR, INTRO_DIR } from '@atian25/zzz-stats-report/node';

// ---------------------------------------------------------------- 参数

/* 配置与 renderer 通过包出口加载；前端资源仍与本服务同目录。
 * 预览图暂时从 checkout 读取，独立 server 资源分发在后续步骤处理。
 */
const HERE = dirname(fileURLToPath(import.meta.url));
/** packages/server/ → packages/ → 仓库根 */
const REPO_DIR = resolve(HERE, '..', '..');
/** 前端三个文件与后端同目录（一起搬过来的） */
const ASSET_DIR = HERE;

/*
 * 两边要的东西不一样，别混：
 *
 *   config/report.json  只供报表渲染器使用，SDK 内置采集频道表
 *   模板 / charts / core / icons / vendor
 *                       只有渲染器要。它**就在 skill 里**，照旧按自己的
 *                       `SKILL_DIR = resolve(HERE, '..')` 定位，服务不需要灌路径。
 */
const CFG_PATH = fileURLToPath(import.meta.resolve('@atian25/zzz-stats-report/config'));

/*
 * 报表配置：**每次渲染现读，不缓存**。
 *
 * 早先这里是 `const CFG = JSON.parse(readFileSync(...))` —— 进程启动读一次，
 * 之后一直用那份。于是改 `config/report.json`（标题、配色、文案）后，
 * 只有重启服务才生效，而重启又会把内存里的 run 全清掉（要重新扫码）。
 *
 * 出过一次很迷惑的症状：改了标题，刷新报表看到的是**半新半旧**——
 * `core.js` / `charts.js` 是每次构建现读的所以新逻辑生效了，
 * 但标题来自这份缓存，还是旧的。
 *
 * 配置只有几十 KB，跟着 22ms 的渲染一起读没有意义去做缓存；
 * 真要缓存也得跟着 mtime 失效，那反而更难对。
 */
const readCfg = () => JSON.parse(readFileSync(CFG_PATH, 'utf8'));

/**
 * 图标 URL：内容寻址，hash 就是 prepareReport 算出来的 sha1/16。
 * 用相对路径，宿主挂在反代子路径下也不用改；缓存靠 immutable（字节由 hash 决定）。
 */
const iconUrl = (hash) => `/api/icons/${hash}.png`;

/**
 * 图标索引：启动时扫一次包内图标目录，建 `sha1/16 → 绝对路径`。
 *
 * 图标是随包发布的**静态资产**，和哪一次采集无关，所以不挂在 run 上——
 * 挂在 run 上会出现「run 被 TTL 回收了，之前渲染的页面刷新后图标全 404」。
 * 目录只有 121 个 PNG（约 1 MB），扫一次的代价可以忽略；改图标要重启服务，
 * 这与「配置每次现读」不冲突：那是数据口径，这是发布资产。
 */
const ICON_INDEX = (() => {
  const index = new Map();
  for (const dir of ['avatars', 'items']) {
    const full = join(ICONS_DIR, dir);
    if (!existsSync(full)) continue;
    for (const name of readdirSync(full)) {
      if (!name.endsWith('.png')) continue;
      const file = join(full, name);
      const hash = createHash('sha1').update(readFileSync(file)).digest('hex').slice(0, 16);
      index.set(hash, file); // 同 hash 直接后者胜出：内容寻址，字节相同
    }
  }
  return index;
})();

/**
 * 介绍页背景图。
 *
 * 它在**仓库根**的 `docs/preview.png`，不在 skill 里 —— 所以 skill 被单独安装、
 * 或者本文件被拷到别处时，这张图根本不存在。早先直接 `join(REPO_DIR, 'docs/preview.png')`
 * 服务它，404 之后介绍页上半屏就是一块空白（而且前端没有任何提示）。
 *
 * 现在启动时探一次：
 *   - 有：正常服务 `/assets/preview.png`
 *   - 没有：路由回 204（前端 `.intro-bg` 的背景图加载失败 → 自然留白），
 *     并在启动横幅里打一行说明，而不是静默 404。
 */
const PREVIEW_FILE = join(REPO_DIR, 'docs/preview.png');
const HAS_PREVIEW = existsSync(PREVIEW_FILE);

const argv = process.argv.slice(2);
const argOf = (name, fallback) => {
  const eq = argv.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3) || fallback;
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};

if (argv.includes('--help') || argv.includes('-h')) {
  console.log(`zzz-stats 本地 Web 服务：扫码 → 取数 → 出报表

用法：node packages/server/serve.mjs [选项]

  --port <n>      端口，默认 3000
  --host <h>      监听地址，默认 0.0.0.0（手机要走局域网 IP 就保持默认）
  --max-runs <n>  同时最多几个 run，默认 8。超了返回 503
  --ttl <分钟>    结束的 run 保留多久供刷新重放，默认 30
  --help, -h      打印本帮助后退出

多人同时用：每次点「开始扫码」是一个独立的 run，互不干扰。
报表构建在内存里完成，**不写磁盘**；要归档请用 collect.mjs + build-report.mjs。
用纯 Node 路径取数，失败时把真实错误显示在页面上，不做浏览器降级。`);
  process.exit(0);
}

const PORT = Number(argOf('port', '3000'));
const HOST = argOf('host', '0.0.0.0');
const MAX_RUNS = Number(argOf('max-runs', '8'));
const TTL_MIN = Number(argOf('ttl', '30'));

if (!Number.isInteger(PORT) || PORT <= 0 || PORT > 65535) {
  console.error(`端口不合法：${argOf('port', '')}`);
  process.exit(1);
}
if (!Number.isInteger(MAX_RUNS) || MAX_RUNS <= 0) {
  console.error(`--max-runs 不合法：${argOf('max-runs', '')}`);
  process.exit(1);
}

const TTL_MS = Math.max(1, TTL_MIN) * 60 * 1000;

// ---------------------------------------------------------------- 运行内核

/*
 * run 表、登录/取数流程、进度事件、登录态复用、TTL 回收、凭据脱敏
 * 全部在 `packages/core-service` —— 本服务和 TRAE App 用的是同一套。
 * 这里只留「本机 HTTP 服务特有的东西」：SSE 帧、路由、静态资源、参数解析。
 *
 * 两处**刻意注入**的开关：
 *   - `sessions`：本服务复用登录态（同一次浏览器会话内不重扫）；TRAE App 不注入，
 *     等于每次扫码。那是策略差异，不是能力差异。
 *   - `validate`：采集完先试构建一次，模板坏了当场暴露，别等用户点开报表才发现。
 *     这里**只校验、不保存产物** —— 真正的渲染发生在每次请求时（见 serveReport）。
 */
const service = createRunService({
  sdk: { login, collect },
  // 登录态最久留 --ttl 分钟；超过就当过期，宁可让用户重扫。
  sessions: createSessionStore({ ttlMs: Math.max(1, TTL_MIN) * 60 * 1000 }),
  maxRuns: MAX_RUNS,
  ttlMs: TTL_MS,
  channel: 'node',
  validate: (files) => {
    const built = buildReport({
      files,
      cfg: readCfg(),
      logWarn: (m) => console.log('[zzz]', redact(m)),
    });
    return {
      fatal: built.fatal,
      note: `报表已就绪（${(Buffer.byteLength(built.html) / 1024 / 1024).toFixed(2)} MB，每次请求现渲染）`,
    };
  },
  logger: console,
});

// ---------------------------------------------------------------- SSE

/**
 * 一条 SSE 事件帧。
 *
 * `id:` 让浏览器的 EventSource 在断线重连时带上 Last-Event-ID；
 * data 里也放一份 seq，客户端据此去重 —— 重连会把缓冲区从头重放，
 * 不去重就会看到重复的进度行。
 */
function frame(ev) {
  return `id: ${ev.seq}\nevent: ${ev.type}\ndata: ${JSON.stringify({ ...ev.data, seq: ev.seq })}\n\n`;
}

/* emit / finish / cancel / startRun / execute 都在 core-service 里；
 * 这里只把事件翻译成 SSE 帧。 */

// ---------------------------------------------------------------- 静态资源

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

/**
 * 静态资源白名单：URL → 磁盘路径。
 *
 * 用**固定表**而不是「把 /assets/ 拼成路径」：后者一旦有人请求 `/assets/../sdk/build.mjs`
 * 就会把源码吐出去。表里的每一项都是明确要提供的文件，没有第二层推断。
 */
const ASSET_ROUTES = new Map([
  ['/assets/app.js', join(ASSET_DIR, 'app.js')],
  ['/assets/style.css', join(ASSET_DIR, 'style.css')],
  /*
   * 介绍页的背景示例图：就是 README 那张报表预览，不另存一份副本。
   * **只有它可能不存在**（它在仓库根的 docs/ 下，不在 skill 里），
   * 所以单独记一个标记，路由那里回 204 而不是 404 —— 见 HAS_PREVIEW 的注释。
   */
  ['/assets/preview.png', PREVIEW_FILE],
]);

/**
 * Landing 的静态图片：`/assets/intro/<name>` 与 `/assets/intro/agents/<name>` → 包内资源。
 *
 * 首页只内嵌 JSON（文案 + 图片地址），图由这里按需服务：
 * 24 张代理人头像 + 1 张预览截图若 base64 内嵌，会给 HTML 加 400KB+，
 * 而浏览器本来就会缓存图片。
 *
 * **只认固定两层的文件名**，不接受 `..`、斜杠或其它扩展名。
 */
function serveIntroAsset(res, pathname) {
  // URL 里的中文名是百分号编码的，必须解码后再拼路径，否则中文头像一律 404
  let name;
  try { name = decodeURIComponent(pathname.slice('/assets/intro/'.length)); }
  catch { return sendText(res, 404, '404 资源不存在\n'); }
  if (!/^(?:agents\/)?[^/\\]+\.(?:jpg|jpeg|png|webp)$/i.test(name)) return sendText(res, 404, '404 资源不存在\n');
  const file = resolve(INTRO_DIR, name);
  // 二次确认没有跳出资源目录（含符号链接解析后的结果）
  if (!file.startsWith(resolve(INTRO_DIR) + sep)) return sendText(res, 404, '404 资源不存在\n');
  return serveFile(res, file, { immutable: true });
}

function serveFile(res, file, { immutable = false } = {}) {
  if (!existsSync(file)) {
    sendText(res, 404, '404 资源不存在\n');
    return;
  }
  const stat = statSync(file);
  res.writeHead(200, {
    'Content-Type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
    'Content-Length': stat.size,
    // 开发服务：每次都回源，避免改了 css/js 刷新看不到变化
    'Cache-Control': immutable ? 'public, max-age=86400' : 'no-cache',
  });
  const s = createReadStream(file);
  // 文件在 stat 与读之间被删掉时，流会报错；不接就是未捕获异常
  s.on('error', () => { try { res.destroy(); } catch { /* 已关 */ } });
  s.pipe(res);
}

// ---------------------------------------------------------------- HTTP 工具

function sendText(res, code, text, type = 'text/plain; charset=utf-8', extra = {}) {
  const body = Buffer.from(text, 'utf8');
  res.writeHead(code, {
    'Content-Type': type,
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    ...extra,
  });
  res.end(body);
}

function sendJson(res, code, obj, extra = {}) {
  sendText(res, code, JSON.stringify(obj), 'application/json; charset=utf-8', extra);
}

function sendHtml(res, html, code = 200) {
  sendText(res, code, html, 'text/html; charset=utf-8');
}

/**
 * 把一条 run 的事件流接给浏览器；已结束的 run 重放完就关。
 *
 * @returns {boolean} run 不存在返回 false（调用方回 404）
 */
function subscribe(req, res, runId) {
  // 同步查表：写响应头之前不能有 await 间隙，否则期间的事件会漏
  if (!service.has(runId)) return false;
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    // 反代/中间层不要缓冲，否则进度会攒成一坨最后一起到
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 1500\n\n');
  // 心跳：SSE 长时间没字节流，有些移动网络/中间层会主动断
  const hb = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(hb);
    }
  }, 15000);
  /*
   * 补放历史 + 挂监听由 core 在**同一个 tick** 里做完。
   * 中间一旦让出事件循环，那一瞬间 emit 出来的进度就永久丢了 ——
   * 而「刷新页面」正好卡在这个窗口上。
   */
  const unsubscribe = service.subscribe(
    runId,
    (ev) => {
      try {
        res.write(frame(ev));
      } catch { /* 对端已断开，close 回调会收尾 */ }
    },
    () => {
      clearInterval(hb);
      try {
        res.end();
      } catch { /* 已关 */ }
    },
  );
  req.on('close', () => {
    clearInterval(hb);
    unsubscribe?.();
  });
  return true;
}

/** 从内存返回某个 run 的报表。**不读磁盘、不写磁盘。** */
/**
 * 渲染并返回一份报表。**每次请求都现算**，不缓存 HTML。
 *
 * 用户定的规则：「http server 就读取数据然后渲染，这时候如果改了模版，
 * 理论上用之前的 json 数据能看到最新的」。
 *
 * 早先这里返回的是采集时就构建好的 `run.html`，那份 HTML 一旦生成就冻结：
 * 之后改了模板 / 组件 / `config/report.json`，刷新同一个 runId 看到的还是旧样子，
 * 只能重新扫码——白白浪费一次登录。
 *
 * 现在渲染的是 run 上的**原始数据**（由 core-service 持有），
 * 本文件只决定「怎么把它变成 HTML」。
 */
async function serveReport(res, runId) {
  const state = await service.state(runId);
  if (!state) {
    sendHtml(res, pageMessage(
      '这次运行不存在或已过期',
      '报表只保留在服务进程的内存里，重启服务或超过保留时间就会消失。<br>回首页重新扫码即可。',
      404,
    ), 404);
    return;
  }
  if (state.error) {
    sendHtml(res, pageMessage('这次运行失败了', escapeHtml(state.error), 500), 500);
    return;
  }
  const files = await service.files(runId);
  // 还在跑 / 还没拿到数据：给一个会自动刷新的等待页，而不是 404
  if (!files) {
    sendHtml(res, pageMessage('报表还在生成中', '这次运行还没有跑完，页面会自动刷新。', 202, true), 202);
    return;
  }
  /*
   * 现渲染。异常不能把服务打挂，也不能让用户看到一坨堆栈——
   * 用一个可读的错误页代替，并把真实原因写进服务端日志。
   */
  let built;
  try {
    built = buildReport({
      files,
      cfg: readCfg(),
      logWarn: (m) => console.log(`[zzz ${runId}]`, redact(m)),
    });
  } catch (e) {
    const message = redact(e?.message ?? String(e)) || '未知错误';
    console.error(`[zzz ${runId}] 渲染失败：`, message);
    sendHtml(res, pageMessage('报表渲染失败', escapeHtml(message), 500), 500);
    return;
  }
  if (built.fatal.length) {
    const text = built.fatal.join('\n');
    console.error(`[zzz ${runId}] 渲染时校验失败：`, text);
    sendHtml(res, pageMessage(
      '报表校验失败',
      `<pre style="white-space:pre-wrap;text-align:left">${escapeHtml(text)}</pre>`,
      500,
    ), 500);
    return;
  }
  sendHtml(res, built.html);
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

/** 极简消息页：错误、未找到、等待中都用它，避免每个分支各写一份 HTML。 */
function pageMessage(title, bodyHtml, code, autoRefresh = false) {
  const refresh = autoRefresh
    ? `<meta http-equiv="refresh" content="2">
       <script>setTimeout(function(){location.reload()},2000)</script>`
    : '';
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>${refresh}
<style>
:root{color-scheme:light dark}
body{margin:0;padding:56px 20px;background:#f5f5f7;color:#16161a;
  font:15px/1.65 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif}
@media (prefers-color-scheme:dark){body{background:#0e0e12;color:#ececf2}a{color:#7d93ff}
  .card{background:#17171c;border-color:#2b2b34}}
main{max-width:560px;margin:0 auto}
.card{background:#fff;border:1px solid #e4e4ea;border-radius:14px;padding:24px}
h1{font-size:18px;margin:0 0 12px}
p{color:#5a5a66;margin:0 0 14px;white-space:pre-wrap;word-break:break-word}
@media (prefers-color-scheme:dark){p{color:#a0a0ae}}
a{color:#3d5ad4}
</style></head><body><main><div class="card">
<h1>${escapeHtml(title)}</h1>
<p>${bodyHtml}</p>
<p><a href="/">← 回首页</a></p>
</div></main></body></html>`;
}

// ---------------------------------------------------------------- 路由

/**
 * 首页示例报表：读仓库自带的脱敏 fixtures（`fixtures/baseline`）算一份 report。
 *
 * 只在首次请求时算一次并缓存 —— 它是**只读的发布资产**，不像账号数据那样每次现读：
 * 内容随仓库变化才需要重启，跟「配置每次现读」不冲突。
 * 缺目录、数据不完整或校验不过时返回 null，首页退化成只有扫码入口，不报错。
 */
/*
 * 首页两份示例：`baseline`（对外展示基线）与 `multigold`（测试数据）。
 *
 * 与截图方案的区别：这里交出去的是**完整的 report 对象**，前端用同一套 ZzzReport 渲染，
 * 图表能动、Tab 能切、指标是真的。只有「算不出 report」时才退回截图。
 *
 * 两份都是 synthetic，uid 是 1000000x、昵称是中性占位名，不含任何人的真实账号。
 */
const SAMPLE_DATASETS = [
  { key: 'a', label: '欧皇档案', dataset: 'baseline' },
  { key: 'b', label: '非酋档案', dataset: 'multigold' },
];
const sampleCache = new Map();

function readSample(dataset) {
  if (sampleCache.has(dataset)) return sampleCache.get(dataset);
  let report = null;
  try {
    const dir = join(REPO_DIR, 'fixtures', dataset);
    if (existsSync(dir)) {
      const files = {};
      for (const name of readdirSync(dir)) {
        if (name.endsWith('.json')) files[name] = JSON.parse(readFileSync(join(dir, name), 'utf8'));
      }
      const prepared = prepareReport({ files, cfg: readCfg(), iconUrls: iconUrl, logWarn: () => {} });
      if (!prepared.fatal.length) report = prepared.report;
    }
  } catch (e) {
    console.error(`[zzz] 首页示例不可用（${dataset}）：`, redact(e?.message ?? e));
  }
  sampleCache.set(dataset, report);
  return report;
}

function readDemoReports() {
  const list = [];
  for (const item of SAMPLE_DATASETS) {
    const report = readSample(item.dataset);
    if (report) list.push({ key: item.key, label: item.label, report });
  }
  if (list.length) console.log(`[zzz] 首页示例报表已就绪：${list.map(x => x.label).join(' / ')}`);
  return list;
}

function readHomeHtml() {
  /*
   * 首页额外带一份示例报表，供「看示例报表」按钮直接演示——不登录、不发请求。
   * 数据来自仓库自带的脱敏 fixtures（synthetic: true），与任何人的账号无关；
   * 缺失时静默降级成「只有扫码入口」，不影响首页可用。
   */
  const demos = readDemoReports();
  /*
   * sampleReport 仍然传第一份：它同时是「示例」这条 URL / onSample 回退路径的数据源。
   * demoImages 现在装的是 report 对象（字段名沿用，前端优先渲染 report、没有才用 src 截图）。
   */
  return buildLoginPage({ sampleReport: demos[0]?.report ?? null, demoImages: demos.length ? demos : null });
}

const server = createServer(async (req, res) => {
  let url;
  try {
    url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
  } catch {
    sendText(res, 400, '400 请求地址不合法\n');
    return;
  }
  const path = url.pathname;
  const method = req.method || 'GET';

  try {
    if (method === 'GET' && (path === '/' || path === '/index.html')) {
      return sendHtml(res, readHomeHtml());
    }

    // Landing 的代理人头像与预览截图：JSON 在首页里内嵌，图从这里走
    if (method === 'GET' && path.startsWith('/assets/intro/')) {
      return serveIntroAsset(res, path);
    }

    if (method === 'GET' && ASSET_ROUTES.has(path)) {
      /*
       * 介绍页背景图在仓库根的 docs/ 下，**skill 被单独安装时它不存在**。
       * 这里回 204（无内容）而不是 404：
       *   - 前端 `.intro-bg` 的背景图请求失败 → 自然留白，页面照常可用；
       *   - 但网络面板里不出现一条红色 404，console 也不会打 error。
       * 启动横幅会说明「没有示例图」，所以不是静默。
       */
      if (path === '/assets/preview.png' && !HAS_PREVIEW) {
        res.writeHead(204);
        return res.end();
      }
      const file = ASSET_ROUTES.get(path);
      return serveFile(res, file, { immutable: path.endsWith('.png') });
    }

    if (method === 'GET' && path === '/healthz') {
      return sendJson(res, 200, { ok: true, live: service.liveCount(), max: MAX_RUNS });
    }

    // 浏览器自己来要这个；204 让网络面板保持干净
    if (path === '/favicon.ico') {
      res.writeHead(204);
      return res.end();
    }

    if (method === 'POST' && path === '/api/start') {
      /*
       * `sessionId` 从请求头取，不从 body —— 前端用的是最简单的
       * `fetch(..., { method: 'POST' })`，加 body 要连带改 CORS 预检那套。
       * 它只是个「同一个标签页」的标签，不是鉴权凭证，见 core-service 的 session store。
       */
      const sessionId = req.headers['x-zzz-session'] ?? null;
      /*
       * 并发上限由 core 判定：**不踢掉别人的 run** —— 那正是上一版的 bug。
       * 满了就明确告诉这个人「现在几个人在用，稍后再试」。
       */
      const started = await service.start({ sessionId: Array.isArray(sessionId) ? sessionId[0] : sessionId });
      if (!started.ok) {
        return sendJson(res, 503, {
          message: started.message,
          live: started.live,
          max: started.max,
        }, { 'Retry-After': '20' });
      }
      return sendJson(res, 200, { runId: started.runId });
    }

    if (method === 'GET' && path === '/api/events') {
      const id = String(url.searchParams.get('runId') || '');
      if (!subscribe(req, res, id)) {
        return sendText(res, 404, '404 没有这次运行（可能已过期，或服务重启过）。回首页重新开始即可。\n');
      }
      return undefined;
    }

    // 只保留「按 run 查状态」，**不提供「当前 run」** —— 那就又变回全局单例了
    if (method === 'GET' && path === '/api/state') {
      const id = String(url.searchParams.get('runId') || '');
      const state = await service.state(id);
      if (!state) return sendJson(res, 404, { message: '没有这次运行' });
      return sendJson(res, 200, {
        runId: state.runId,
        finished: state.finished,
        hasReport: state.hasReport,
        error: state.error,
        uid: state.uid,
        nickname: state.nickname,
        stages: state.stages,
      });
    }

    if (method === 'GET' && path === '/api/report') {
      const id = String(url.searchParams.get('runId') || '');
      if (!id) return sendJson(res, 400, { message: '缺少 runId' });
      const state = await service.state(id);
      if (!state) return sendJson(res, 404, { message: '没有这次运行' });
      if (!state.finished) return sendJson(res, 409, { message: '采集尚未完成' });
      const files = await service.files(id);
      if (!files) return sendJson(res, 422, { message: state.error || '没有采集数据' });
      /*
       * 图标走 HTTP，不内联：report.icons 是 hash → `/api/icons/<hash>.png`，
       * 内容寻址所以可以 immutable 长缓存。单文件 HTML 才需要内联（`buildReport`
       * 不带 iconUrls），这里是浏览器请求，没有理由每个 run 再背 1 MB base64。
       */
      const result = prepareReport({
        files,
        cfg: readCfg(),
        iconUrls: iconUrl,
        logWarn: m => console.log(`[zzz ${id}]`, redact(m)),
      });
      if (result.fatal.length) return sendJson(res, 422, { message: redact(result.fatal.join('；')) });
      return sendJson(res, 200, { report: result.report });
    }

    if (method === 'GET' && path.startsWith('/api/icons/')) {
      const name = path.slice('/api/icons/'.length);
      // 只认 `<16位hex>.png`：不拼路径、不接受子目录，杜绝穿越
      const hash = /^([0-9a-f]{16})\.png$/.exec(name)?.[1];
      if (!hash) return sendText(res, 404, '404 资源不存在\n');
      // 查启动时建的静态索引：与 run 无关，run 被回收也不影响已发出的页面
      const file = ICON_INDEX.get(hash);
      if (!file) return sendText(res, 404, '404 资源不存在\n');
      return serveFile(res, file, { immutable: true });
    }

    if (method === 'GET' && (path === '/report' || path === '/report.html')) {
      const id = String(url.searchParams.get('runId') || '');
      // 没有 runId 时不猜「最近一个」—— 那会让 A 看到 B 的报表
      if (!id) {
        return sendHtml(res, pageMessage(
          '缺少 runId',
          '报表是按每次运行单独保存的，不能靠「最近一次」推断。<br>回首页重新扫码，跑完会自动跳转过来。',
          400,
        ), 400);
      }
      return serveReport(res, id);
    }

    return sendText(res, 404, '404 没有这个页面\n');
  } catch (e) {
    // Upstream errors can include credentials or local build paths: never echo them.
    console.error('[zzz] 请求处理失败');
    if (!res.headersSent) sendJson(res, 500, { message: '服务内部错误，请重试或联系维护者' });
    else res.end();
  }
});

// ---------------------------------------------------------------- 启动

function lanAddresses() {
  const out = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const nic of list ?? []) {
      if (nic.family === 'IPv4' && !nic.internal) out.push(nic.address);
    }
  }
  return out;
}

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.error(`端口 ${PORT} 已被占用。换一个：--port 3001（或先把占用的进程停掉）`);
  } else if (e.code === 'EACCES') {
    console.error(`没有权限监听 ${HOST}:${PORT}。1024 以下的端口需要 root，换一个 3000 以上的。`);
  } else {
    console.error('[zzz] 服务启动失败：', e.message);
  }
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const lines = [
    '',
    '绝区零 调频数据 · 本地服务',
    `  本机    http://127.0.0.1:${PORT}/`,
  ];
  if (HOST === '0.0.0.0' || HOST === '::') {
    for (const ip of lanAddresses()) lines.push(`  局域网  http://${ip}:${PORT}/   ← 手机用这个`);
  }
  lines.push(
    '',
    `  多人同时用：每次点「开始扫码」是一个独立 run，同时最多 ${MAX_RUNS} 个（--max-runs 可调）`,
    '  报表只在内存里，不写磁盘；要归档请用 collect.mjs + build-report.mjs',
    '  取数路径：纯 Node（不降级）。扫码要真人，页面会等你。',
    HAS_PREVIEW
      ? '  介绍页示例图：docs/preview.png（仓库根）'
      : `  ⚠️  没有介绍页示例图（${PREVIEW_FILE} 不存在）：页面照常可用，上半屏留白。`,
    hostNote(HOST),
    '',
  );
  console.log(lines.join('\n'));
});

/** 监听公网地址时的提醒 —— 这个页面能让局域网里任何人发起一次登录流程。 */
function hostNote(host) {
  if (host !== '0.0.0.0' && host !== '::') return '  只监听本机地址。';
  return '  ⚠️  已监听 0.0.0.0：同一局域网内的人也能打开这个页面并发起登录，用完记得关。';
}

/* 定期回收结束的 run，释放内存里那份原始数据。 */
const reapTimer = setInterval(() => { void service.reap(); }, 60 * 1000);
reapTimer.unref();

for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
  process.on(sig, () => {
    // 信号回调里只调同步路径：这两个方法的函数体里没有 await，整段立即执行
    void service.cancelAll(`收到 ${sig}`);
    void service.dispose();
    server.close();
    process.exit(code);
  });
}
