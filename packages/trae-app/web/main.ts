/**
 * 页面入口：连上宿主，把状态交给 React 渲染。
 *
 * 只调用一次 `mountApp()`（Kit 负责握手、身份、清理）。业务动作全部经
 * `app.callTool` 回到本应用的 HTTP MCP 服务，页面自己不持有任何凭据。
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
/**
 * 只有握手成功才把 client 交出去。
 *
 * 这个页面同时也是应用星球的公开入口：直接用链接打开没有宿主桥，拿到的 `app`
 * 调什么都会失败。此时保持 `false`，页面渲染只读的公开预览（落地页 + 示例档案），
 * 而不是整页换成「连不上宿主」。
 */
let hostReady = false;
const getClient = (): PageClient | null => (hostReady ? client : null);

const paint = (): void => {
  root.render(createElement(Root, { client: getClient }));
};

const app = mountApp<AppState>({
  name: 'trae-app',
  state: stateSchema,
  render: paint,
  onError(error) {
    hostReady = false;
    // 控制台是宿主唯一的取证入口（`logs console` 能读到）。
    console.warn('[zzz] 连不上宿主，改为公开预览', error);
    paint();
  },
});

client = app as unknown as PageClient;
paint();
void app.ready.then(() => {
  hostReady = true;
  paint();
}).catch(() => {
  // 失败已经由 onError 处理：页面停在公开预览，动作点击时再说明原因。
});
