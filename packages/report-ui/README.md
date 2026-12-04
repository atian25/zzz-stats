# @atian25/zzz-stats-report

绝区零专属报表 SDK：采集 SDK 负责 login/collect，本包负责数据计算、完整性校验及 React 报表。

**当前为 Git-only 开发阶段，`private: true`，尚未发布 npm。** 仓库 workspace 可直接使用；外部宿主暂不能通过 registry 安装本包。skill 新依赖亦需等后续正式发布才能用于新的外部安装，本次不会发布包或创建 release/tag。

## React（DSH 插件、其他宿主）

```jsx
import { ZzzReport } from '@atian25/zzz-stats-report';
import '@atian25/zzz-stats-report/styles.css';

function Panel({ report }) {
  return <ZzzReport report={report} onPrivacyChange={state => console.log(state)} />;
}
```

`report` 由宿主后端 `prepareReport` 提供。组件接收新 props 即更新；每份实例有独立的隐私、版本和条目类型筛选状态。它不修改宿主标题、不注册全局 DOM id。React/ReactDOM 是 peer，由宿主提供；DSH Client bundle 必须 externalize 宿主的 React，不另装一个 React 运行时。

## 扫码到报表的完整 React 流程

```jsx
import { ZzzStatsApp, createHttpAdapter } from '@atian25/zzz-stats-report';
import '@atian25/zzz-stats-report/styles.css';

const adapter = createHttpAdapter(); // 同源 HTTP + SSE，稳定的标签页 sessionId
function App() { return <ZzzStatsApp adapter={adapter} />; }
```

`ZzzStatsApp` 组合 `LoginPanel`、`CollectionStatus` 和 `ZzzReport`。首页不自动申请二维码；点击后启动，扫码遮罩、有效期、重连、进度、错误重试与完成后的报表都在同一个 React UI 中。默认完成后内联报表，不强制跳转或改宿主路由。

完成后「重新采集」是低频操作，作为 `ZzzReport` 的 `actions` 插槽渲染在标题行右端（幽灵小按钮），不单独占一行；宿主也可以传自己的按钮。

入口是**宣传页**：左侧「法厄同大人，久等啦！」+ 主 CTA「开启我的调频档案」，右侧代理人立绘位（当前是带 `AGENT STANDBY` 轮廓的占位框，换成透明立绘时只替换 `.zzz-login-portrait` 的内容，布局不用动），下方「那些与你相遇的瞬间」接现有报表截图。

入口页自带一张报表缩略图（`assets/intro/sample.jpg`，来自 `docs/preview.png` 的顶部，脱敏基线），由 `buildLoginPage()` 以 data URL 内嵌，`introImage: false` 可关掉。图里的账号是仓库自带的合成测试数据，不是真实账号。

入口可选传 `sampleReport`（一份已算好的 report）：「开始扫码」旁边会多一个「看示例报表」，点了直接渲染它，**不登录、不调 adapter、不发起任何采集请求**，右上角换成「返回扫码」。不传就只有扫码入口。`buildLoginPage({ sampleReport })` 会把示例内嵌进页面，服务端据此让新访客先看效果。

其他宿主实现一个 adapter 即可，不必使用 HTTP：

- `start({ signal }) → Promise<{ runId }>`
- `subscribe(runId, onEvent, onConnection) → unsubscribe`
- `getReport(runId, { signal }) → Promise<report>`

事件沿用 `stage/log/qr/account/done/error/cancelled`，形状 `{ type, data }`，`data.seq` 用于重放去重。二维码形状为 `{ dataUrl, ttlMs }`，只接受 SDK 编码的 PNG。后端负责真实登录与取数；前端适配器和组件不持有 Cookie。卸载/重新开始会取消等待并退订，不能把取消前端等待视为撤销已经发出的后端采集。

内置 HTTP adapter 对应 `/api/start`、`/api/events?runId=`、`/api/report?runId=`。`buildLoginPage()` 可生成同样完整 UI 的自包含页面。DSH 使用自己的消息通道实现 adapter，组件不依赖 DSH SDK。

## Node / Express

```js
import { prepareReport, buildReport } from '@atian25/zzz-stats-report/node';

// 供 React UI 消费：数据校验失败时不要交付可信报表。
const result = prepareReport({ files });
if (result.fatal.length) throw new Error(result.fatal.join('\n'));
const report = result.report;

// Express 每次请求拿存好的 JSON，使用当前配置/组件重新渲染页面。
app.get('/report/:id', (req, res) => {
  const files = runs.get(req.params.id)?.files;
  if (!files) return res.sendStatus(404);
  const { html, fatal } = buildReport({ files });
  if (fatal.length) return res.status(422).json({ fatal });
  res.set('Cache-Control', 'no-store').type('html').send(html);
});
```

HTML 是独立可发送的页面：内嵌 React、ECharts、样式、图标和数据，无 CDN/外部网络依赖。页面与插件使用同一个 `ZzzReport`，并非 SSR 静态字符串替代交互。每次 `buildReport` 默认重新读取配置、资源并构建 bundle；需要生产缓存时，由宿主显式传入版本化 `pageAssets`，模板变化必须主动失效。

### 图标：单文件内联，HTTP 走 URL

`prepareReport` 默认把图标内联成 PNG dataURL —— `buildReport` 的单文件 HTML 没有服务器，只能这样。走 HTTP 的宿主（如本地服务）应传 `iconUrls`，把 base64 换成内容寻址 URL：

```js
const result = prepareReport({
  files,
  iconUrls: hash => `/api/icons/${hash}.png`, // hash = 图标 PNG 的 sha1 前 16 位
});
res.json({ report: result.report });          // report.icons: hash → URL
// result.iconFiles: hash → 包内绝对路径，交给静态路由按 hash 返字节
```

`report` 体积因此从 1065 KB 降到 95 KB（baseline，80 张图标）；图标由浏览器按 hash 长期缓存（`Cache-Control: immutable`），字节由 hash 决定，换图必然换 URL。组件本身不区分两者——它只把 `report.icons[key]` 放进 `<img src>`。

`iconFiles` 只在传了 `iconUrls` 时出现，取路径前已做 ID 数值白名单与目录边界校验。

## 纯数据入口

```js
import { computeReport, validateReport } from '@atian25/zzz-stats-report/core';
const { report, notes, internals } = computeReport({ files, cfg, icons });
const { warnings, fatal } = validateReport({ report, internals, cfg });
```

纯入口不依赖 React、文件系统或宿主 SDK。`files` 接受 Map/对象（13 个 API 响应文件和可选 meta.json）；`cfg` 为 ZZZ 专属配置。`prepareReport` 负责默认配置与包内图标加载，不能传到浏览器 bundle。

## 安全及生命周期

- 数据不完整时不判欧非，不生成虚假称号；结构/口径矛盾返回 fatal。
- 默认隐私开关只改变显示，不脱敏原始数据；公开发布前应对 `files` 做真实脱敏。
- React Tooltip 使用文本/React 节点，不注入不可信 HTML。
- 卸载时清理图表、ResizeObserver、鼠标监听；多实例互不共享可变状态。
- 不承担登录、Cookie、落盘、HTTP 框架或宿主插件注册策略。

## 包边界

`core/`：口径与数据验证；`node/`：资源适配和页面生成；`src/`：原生 React UI；`assets/`：默认配置和图标。旧 skill 的 DOM 模板暂留作迁移基线，不再被生产报表入口调用。
