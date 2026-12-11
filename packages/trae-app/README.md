# TRAE App

## 这个应用是什么

《绝区零》调频档案的 TRAE 宿主：用户扫码授权后，把米游社的抽卡记录汇总成统计档案。
业务不在这里实现，本目录只做宿主适配：

| 关注点 | 从哪来 |
| --- | --- |
| 一次采集的编排（run 表、登录/取数、事件、TTL、脱敏） | `@atian25/zzz-stats-core-service`（npm 上的发布版）。以前是手工 `cp` 一份到 `src/vendor/`，漏同步的表现是「上游新增的事件字段（如绳匠头像）在 App 里永远是空的」且不报错，所以改成直接用发布包。它**不带类型**（包里只有 `index.mjs`），类型由 `src/types/core-service.d.ts` 手写声明；包发出 `index.d.mts` 之后删掉那个文件即可 |
| 登录与取数 | `@atian25/zzz-stats-sdk`（只用 `channel: 'node'`） |
| 报表数据 | `@atian25/zzz-stats-report` 的 `computeReport` + CDN 图标解析器，见 `src/report.ts` |
| 报表 UI | 报表包的完整流程组件 `ZzzStatsApp`（通讯卡 + 报表与本地服务同一套），见 `web/app.tsx` |
| 页面与服务的通信 | 同源 HTTP `/zzz/*`（`server/browser.ts`），把报表包的 `LoginAdapter` 接到轮询接口上（事件语义原样透传，不自己造阶段），见 `web/adapter.ts` |
| 首屏示例档案与代理人 | 构建期由 `scripts/sync-assets.mjs` 从 `fixtures/{baseline,multigold}`（脱敏）+ 包内立绘生成 `web/demo.ts`，不扫码也能看到完整档案 |

**页面只有一条通道：`/zzz/*`，宿主内外一致。** 这个 App 就是一个 Node 服务，
宿主里只多了一个 MCP 客户端用来跟 bot 对话；采集链路（二维码、进度、报表）不该分两套。
身份来自**页面生成、存在 localStorage 的会话 token**（请求头 `x-zzz-session`，subject `web:<token>`）。
不用 cookie 的原因：宿主 iframe 的 origin 是 `trae-mcp-app://<id>`，与站点不同源，
跨源请求既不带 cookie 也要过 CORS 预检（实测现象就是「一直转圈」）。
`server/browser.ts` 因此必须在 `/zzz` 上回显 `Access-Control-Allow-Origin` 并放行
`content-type, x-zzz-session`；身份只在请求头里，所以回显任意 origin 也不会泄露数据。
路径**刻意不放在 `/api` 下**，因为框架会把 `/api` 前缀整段交给 TRAE 网页登录。

| 接口 | 作用 |
| --- | --- |
| `POST /zzz/start` | 开一次同步（同一个人已有在跑的那条就直接复用；带登录票据时免扫码） |
| `GET /zzz/poll?runId&afterSeq` | 增量进度；二维码就在 `qr` 事件里 |
| `GET /zzz/report?runId` | 已完成报表（按 runId 读，不校验归属） |
| `POST /zzz/cancel` | 取消正在进行的同步 |

对话侧（MCP）只剩 `zzz_start_scan`（只打开面板，不建 run）/ `zzz_query_run` /
`zzz_get_summary` / `zzz_cancel_run`，全部按 TRAE 账号 `subject` 做归属检查；
`runId` 可省略，默认读该账号最近一次同步。
**宿主里的页面在采集完成后调一次 `zzz_attach_run`**，把这条 run 挂到 TRAE 账号上，
「登录（扫码）完再对话」才成立；浏览器里没有 MCP 客户端，这一步自然跳过。

**登录态复用**：按浏览器 token（`x-zzz-session`）把已登录的 SDK session 留在服务端内存，
同时用 AES-256-GCM 签一张加密票据（`src/tickets.ts`）下发，页面存 localStorage。
票据有效 1 天、AAD 绑定 token，换浏览器解不开；Cookie 过期时编排内核自动换新码。
密钥取 `ZZZ_TICKET_KEY`，没配就用进程随机密钥（重启后票据失效，退回扫码）。

**已完成的报表按 runId 可读**（不校验归属），扫码期间的事件（含二维码）仍只回给发起人。
run 只在内存里保留 30 分钟。页面**不再往地址栏写 `#run=`**：每次点入口都开新的一单，
刷新后的恢复走 IndexedDB（浏览器）/ `zzz_resume`（宿主）。

**图标不能走米哈游 CDN，也不能去改宿主的 CSP。** 页面资源跑在 `trae-mcp-app://` 沙箱里，
宿主默认 `img-src` 只有 `'self' data: blob: <站点 origin>`：CDN 图标会被整批拦成破图；
而声明 `ui.meta.ui.csp.resourceDomains` 加白名单，会被客户的策略引擎判成
**`policy_denied`（`reason: load`）——应用直接打不开**，客户端日志实测过（v9 事故）。
现在的做法是**同源路由**：`scripts/sync-assets.mjs` 把 `report-ui/assets/report/icons` 的
120 张 PNG 在构建期内联成 `src/vendor/icon-bytes.ts`，`server/main.ts` 的 `routes` 出
`GET /icons/:dir/:id.png`（immutable 缓存，`dir` + 纯数字 `id` 查表，查不到 404），
report 里的 `icons` 值就是 `/icons/<dir>/<id>.png`——能落到站点 origin 是因为 runtime 给
`mcp-app.html` 注入了 `<base href="<origin>/">`。

**绳匠头像必须走「精确域名 CSP 白名单」，不能同源代理、不能通配。** 两条约束同时成立：
报表包的 `projectEvent` 只接受 `https://<host>.(mihoyo|miyoushe|hoyoverse).com/`（同源地址
与 `data:` 一律丢掉，表现是页面退回昵称首字），而宿主默认 `img-src` 只有
`'self' data: blob: <站点 origin>`（米游社 CDN 会变成裂图）。解法是 `ui.meta.ui.csp.resourceDomains`
里写**精确 host**（`upload-bbs.miyoushe.com` 等）。
**写成 `https://*.mihoyo.com` 会让应用直接打不开**（`policy_denied`，v9 事故，客户端
`renderer.log` 里有 `[TraeApp runtime failed] ... reason: load`）。

**头像要在登录后立刻出现**：正式 `account` 事件带昵称/UID，但要等 `collect()` 跑完（几十秒），
所以编排内核在登录成功、进 `collect()` 之前先发一条**只带头像**的 `account` 事件
（`announceAvatar()`，昵称留空由渲染层退回「绳匠」），采集结束再发一条覆盖。见 `packages/core-service/index.mjs`。

**同步中就用紧凑头像尺寸**：报表包只在 `linked` 态把 `--duo-slot` 收到 72px，`syncing` 仍是 120px，
于是头像「先大后小跳一下」。`web/app.css.txt` 里把 `[data-state="syncing"]` 按三档断点对齐到
`linked` 的尺寸（72 / 64 / 56 / 52）。

**二维码轮询在宿主侧带一层重试**（`src/runs.ts` 的 `resilientFetch`）。passport 对机房出口 IP
会回 `retcode -3503`「当前设备或网络环境存在风险」，而 SDK 0.1.4 是一次失败就整次登录作废，
用户看到的是「二维码刚出来两三秒就变黑、倒计时还在走」。等 SDK 发布自带这条重试的版本后，
这个包装可以整段删掉。

改报表包（样式、配置）之后要先 `npm run sync:assets` 把资产内联进产物；
升级报表包同理。**发布包必须走 `npm run prepare:release -- <OUT> --app-id <id>`**，
它会额外删掉 `runtime/src/`（不删的话平台构建任务会反复重启后失败）。原因见
`scripts/prepare-upload.mjs` 与仓库根 `AGENTS.md` 的 `packages/trae-app/` 一节。

下面的内容是平台脚手架自带的通用说明，仍然适用。

A Node.js 20 application using `defineApp` and `mountApp` from TRAE App Kit.
The starter displays Hello World without writing data. Add business tools to
`defineApp.tools` when needed; their default visibility is both model and app.
The model-visible `show_app` opens a tool panel on the right side of the task.
Inline cards suit compact conversation results; tool-panel is the panel on
the right side of the task. Global is the user-launched entry, independent of a
conversation. `open_app` is the App-only Global tool; `read_state` is App-only.
Kit owns the Runtime dependency. The build tools discover its installed Runtime
through the Runtime's `/tools` entry; no direct Runtime dependency is needed.
HTTP and MCP share state and request identity; Web and MCP Global render the
same View. Runtime owns transport and lifecycle. CLI owns compilation and packaging.

For a simple public page, keep temporary interaction state in the shared
`web/main.ts` and call your own render function when it changes. Retain the
standard MCP/Global entrypoints. Do not add account storage, login or backend
tools for pure page calculations. The Kit has no `setState`, `updateState` or
`context.state` API. Default storage rejects anonymous writes.
If a host page explicitly calls a business tool, inspect `result.isError`,
parse `result.structuredContent` and render it yourself; `callTool` does not
automatically render its response. Do not reload a transient result from storage.
Keep the generated machine name stable; use `ui.title` for the displayed title.

When generated with `--login`, preserve the `current_user` tool, `/api/me`
route and `app.read` account loader. Identity comes from the current verified
request. Keep pure interactions in the page even when login is enabled.
Any added server read needs matching HTTP and MCP entrypoints selected through
`app.read({ path, tool })`; relative `fetch('/api/...')` does not work inside
the native Global entry.

## Business Files

| Path | Responsibility |
| --- | --- |
| `server/main.ts` | defineApp, business tools and optional server extensions |
| `shared/schema.ts` | State schema and initial values |
| `web/main.ts` | mountApp, rendering and optional page interactions |
| `scripts/build.mjs` | Existing build entry delegating to the CLI |
| `web/index.html` | Shared page; add assets when needed |
| `skills/<app-name>/SKILL.md` | Agent business routing |

Extend the existing `defineApp` call with config, routes, storage, DI, lifecycle
and MCP registration as needed. Extend `mountApp` with business callbacks and
use its returned read/callTool/sendMessage/connector capabilities.
Extract business Services into separate files when useful.
The Kit README documents the extension contracts and migration mapping.
Use `.js` extensions in relative TypeScript imports for native Node ESM output.
Keep `trae-app.structure.json` v1; multiple roles may point to one entry file.

## Commands

| Command | Result |
| --- | --- |
| `npm install` | Install dependencies and create the lockfile; retain it for releases |
| `npm run lint` | Check JavaScript and TypeScript with basic ESLint rules |
| `npm run build` | Lint, typecheck and emit modules, pages and capabilities |
| `npm start` | Cloud hosting startup for the built application; do not run locally |
| `npm run check` | Lint, typecheck and statically check existing artifacts |
| `npm run prepare:release -- NEW_OUTPUT --app-id APP_ID` | Prepare FunctionWeb source and upload ZIP with the production App link |
| `npm run prepare:site -- SITE CALLBACK NEW_OUTPUT` | Prepare custom OAuth Connector metadata; requires a production auth provider |

JavaScript and TypeScript use basic ESLint correctness rules, without Egg,
line-length, brace-style or statements-per-line restrictions. Unused variables
are not lint errors. The command covers
`.js`, `.mjs`, `.cjs`, `.ts`, `.tsx`, `.mts` and `.cts` sources and configuration.
Generated output and dependencies are excluded.
Lint dependencies use a separate TypeScript 5.9 Compiler API through npm
overrides. Typechecking and backend emission use TypeScript 7's native compiler.

Run builds, lint and runtime verification only within the user's authorized scope.
Platform registration, deployment, publishing and listing use the Developer Kit plugin.
Every application creation, integration or modification iteration must build/check,
confirm the original project/session association, upload this iteration's source,
deploy, and read back the exact Release/deployment/HTTPS entry. When the original
Release has `auto_publish=true`, wait for published/current and report the
publication result. Otherwise report that the Preview candidate is ready.
Do not append an explicit publish to ordinary creation or deployment.
Confirm the actual result before declaring completion.

Agents must not start localhost, 127.0.0.1, ::1 or other local business servers,
including `trae-app dev`, `npm run dev`, local `npm start` or direct equivalents.
Keep the cloud `start` command. Do not replace deployment with a local runtime card.
Report failed, unknown or incomplete steps and resume from the original request receipt.
`prepare:site` does not implement or enable a production OAuth provider. Local
development auth deliberately refuses `NODE_ENV=production`. Managed deployments
read platform login automatically when `TRAE_RUNTIME_MANAGED=1`; no credentials
or origin configuration belongs in application code. Developers do not set
platform environment variables or write code to read them. Standalone deployments
can configure `trae.login` or use a supported custom production provider.
For platform login, declare `auth: "trae"` on the application's
MCP server in `package/.mcp.json` so the build includes the login declaration.
TRAE binds its credentials to the admitted cloud App and same-origin MCP.
No App ID, authorization template or Connector declaration is needed.
Third-party MCP servers keep their own authentication.

For a deployed App that can open a public card before users consent, add
`mcpAuthPolicy: 'optional'` to `trae.login` when the target TRAE version supports
optional first-party Connectors. The Runtime accepts MCP requests with no
Authorization header. It still validates any Bearer credential it receives.
Also declare `"auth_policy": "OPTIONAL"` on the same `"auth": "trae"` server
in `package/.mcp.json`. The build includes that declaration in the static
capability package so the host can inspect it before asking for consent.
Keep public tools and resources safe to call without an identity. In a tool that
reads or changes personal data, call `getTraeContext()` before calling the
business Service. It returns the verified identity or throws `login_required`.
Use the TRAE panel to validate both call paths before enabling this policy.

On the object returned by `mountApp`, use `client.connector.isAvailable()` to check the
connected host capability. Bind `client.connector.authorize()` to the
authorization button and `client.connector.revoke()` to the revoke button.
Neither operation accepts an App ID, Provider, URL or credential.
Cancellation returns `{ confirmed: false }` and preserves the anonymous card.
Successful changes reload the document in the same panel; initialize the new
document from current server state. The old document's pending request may
end during this reload. A failed revoke must leave the real state visible and
show an error. For `client.mode === 'web'`, retain the application's existing
browser login and session logout routes.

## Identity And Storage

`getAppContext()` exposes the request's Inversify child container, request, response and
verified `subject`. HTTP and MCP use the same subject. Never cache request identity
in singleton fields or derive identity from a client-supplied argument.
`getTraeContext()` is reserved for trusted Seshat identity.

Managed login reads platform credentials, enabled state and registered origins
from the environment. `SESHAT_ENABLED=false` resolves to `{ enabled: false }`;
Runtime checks that flag and does not mount platform Web/MCP authentication.
Public endpoints remain accessible, and business permission checks still apply.
Optional `trae.login` settings select shared session storage,
scopes, session lifetime or a business-user adapter; encrypted cookies are the
default when no shared store is supplied. Runtime uses the host request's PPE
value for Seshat and same-origin HTTP reads: when present, set `x-tt-env` to that
value and `x-use-ppe` to `1`; otherwise omit both headers.
Host-issued MCP requests use the host route.
The host fills missing PPE headers on HTTPS requests without domain filtering.
Explicit headers take precedence case-insensitively, including empty values and `0`.

The default storage returns initial state for anonymous reads and rejects anonymous writes.
It hashes verified subjects into separate files, bounds reads, and atomically replaces
validated JSON. `trae.dataDirectory` comes from `TRAE_APP_DATA_DIR`, with a local
`.trae-app-data` default in development. Production writes require an explicitly
configured directory or a replacement database adapter. A writable directory alone
does not guarantee durability across deployments.

## Build And Release

`dist/server.mjs` is generated. Emitted modules preserve the declared source roles.
Kit owns the standard bindings and routes; business extensions remain optional.
The CLI compiles `web/main.ts` for both surfaces, with explicit surface selection,
and writes banner context only into the normal Web page. The hosted platform
loads the banner separately; local builds do not mount it. Preserve
`<!-- TRAE_PAGE_ENTRY -->`.
Keep existing tool names, `ui://` resource URI and Global metadata stable.

Edit `.mcp.json`, `capabilities.json` and `plugin.json` under `package/`.
Other files under `package/`, `dist/` and `plugin/` are generated.

Builds create `dist/package/index.json` and `dist/package/<sha256>.zip`.
The server serves these files unchanged; it never packages files or rewrites
MCP URLs from the request Host. Hosted release ZIPs retain
`https://${traeapp.hostname}/__trae_mcp` for host-side domain injection.
App Dev uses its build-time local address. Missing artifacts return 404;
rebuild the application to regenerate them.

Release preparation requires a current `package-lock.json` without local/workspace
dependencies. Local preparation bundles compiled entries and their runtime dependencies,
preserving constructor metadata and shared DI tokens. Root `build.sh` copies the complete
runtime to deployment `dist/`; it does not install dependencies.
`dist/run.sh` listens on `0.0.0.0`, reads `PORT` and defaults to 8000.
The command prepares `source/` and `upload/package.zip`, but does not upload or publish.
Use the registered cloud App ID for `--app-id`. Without it, the web banner
does not show an Open in TRAE button.

API, Web and MCP share one Express app and one listening port. Keep MCP tools, Global
metadata, UI resource identity, login endpoints and project/deployment v1 fields stable.
Existing projects retain their declared entry paths and working build contracts.
