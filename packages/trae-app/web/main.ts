/**
 * 页面入口。
 *
 * 采集链路只有一条：同源 HTTP（`/zzz/*`），宿主内外完全一致。
 * `mountApp` 在这里只做两件事：
 *   - 告诉页面「现在是不是在 TRAE 宿主里」（`app.mode === 'host'`）；
 *   - 提供宿主里的 MCP 客户端，用于采集完成后把档案挂到 TRAE 账号上给 bot 对话用。
 *
 * 浏览器里没有宿主桥（`/api/state` 会 401），那是预期：页面照常渲染，
 * 扫码、进度、报表都走服务自己的接口。
 */
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { mountApp } from '@byted-trae/trae-app-kit/web';
import { stateSchema } from '../shared/schema.js';
import type { AppState } from '../shared/schema.js';
import { Root } from './app.js';
import appCss from './app.css.txt';
import reportCss from './report.css.txt';

interface PageClient {
  callTool(args: { name: string; arguments: Record<string, unknown> }): Promise<unknown>;
}

const host = document.getElementById('app');
if (!host) throw new Error('页面缺少 #app 容器');

/**
 * 样式全部以文本方式注入 `<style>`。
 *
 * 不 `import 'x.css'`：构建器用 esbuild 的默认配置打包 `web/main.ts` 到单个 JS，
 * CSS 会被单独输出成另一个文件而没有被 HTML 引用（实测产物里 CSS 直接丢了）。
 * 报表样式来自报表包，用 `scripts/sync-css.mjs` 同步成 `report.css.txt`。
 */
for (const [id, text] of [['shell', appCss], ['report', reportCss]] as const) {
  const style = document.createElement('style');
  style.dataset.zzz = id;
  style.textContent = text;
  document.head.appendChild(style);
}

const root = createRoot(host);
let client: PageClient | null = null;
/** 宿主模式由构建期常量决定（`index.html` 是 web，`mcp-app.html` 是 host）。 */
let hostMode = false;

const paint = (): void => {
  // 传值而不是 getter：首帧还没有客户端，桥接好后重新渲染会把 `client` 换上去，
  // 页面里「恢复上一次同步」的副作用才会跟着再跑一次。
  root.render(createElement(Root, { client: hostMode ? client : null }));
};

const app = mountApp<AppState>({
  name: 'trae-app',
  state: stateSchema,
  render: paint,
  onError(error) {
    // 浏览器里没有宿主桥，`/api/state` 会 401：采集走 `/zzz` 不受影响。
    hostMode = false;
    console.info('[zzz] 没有宿主连接，使用服务自己的 HTTP 通道', error);
    paint();
  },
});

client = app as unknown as PageClient;
hostMode = app.mode === 'host';
paint();
void app.ready.then(() => {
  hostMode = app.mode === 'host';
  paint();
}).catch(() => {
  // 失败已经由 onError 处理：页面继续用 HTTP 通道。
});
