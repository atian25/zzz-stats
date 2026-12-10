# @atian25/zzz-stats-core-service

zzz-stats 的**一次采集编排内核** —— 宿主无关。

run 表、登录/取数流程、进度事件、登录态复用、TTL 回收、凭据脱敏都在这里。
`packages/server`、TRAE App、DSH 这些宿主只负责三件事：起自己的传输、决定报表怎么渲染、解析自己的参数。

```bash
npm i @atian25/zzz-stats-core-service
```

## 用法

```js
import { createRunService, createSessionStore } from '@atian25/zzz-stats-core-service';

const service = createRunService({
  sdk: { login, collect },                    // 采集层，见下方注入契约
  sessions: createSessionStore(),             // 不传＝关闭登录态复用
  validate: (files) => buildReport({ files }),// 只校验，不保存产物
  maxRuns: 8,
  ttlMs: 30 * 60 * 1000,
  channel: 'node',
});

const { ok, runId } = await service.start({ sessionId }); // 满了返回 { ok:false, code:'busy' }
service.subscribe(runId, ev => send(ev), () => done());   // 同步：同一个 tick 里补放历史 + 挂监听
const s = await service.state(runId);                     // { phase 相关字段、uid、nickname、avatar、stages… }
const files = await service.files(runId);                 // 原始采集数据（13 个键的 Map）
await service.cancel(runId, '用户取消');
await service.dispose();                                  // 进程退出必须调：关掉借来的 session
```

## 注入契约

| 注入 | 作用 | 不传的后果 |
|---|---|---|
| `sdk.login` / `sdk.collect` | 采集层（`@atian25/zzz-stats-sdk` 或自定义） | 直接抛 `TypeError` |
| `validate(files)` | 采集完先试构建一次，返回 `{ fatal }` | 不校验，模板坏了要等用户点开才发现 |
| `sessions` | 登录态复用 | **不传＝每次重扫**（TRAE App 就是这样） |
| `logger` | 日志出口 | 用 `console` |

## 四条硬规则

- **run 上存的是原始数据，不是预渲染的 HTML**。渲染发生在宿主每次取报表时，所以改模板对已采集的 run 立刻生效。
- **`validate` 只校验、不保存**。换成「提前渲染好存起来」＝让改模板对旧 run 失效。
- **并发满了返回 `busy`，不踢掉别人的 run**。这是多人同时用的服务，没有「当前 run」这种全局单例。
- **`subscribe` / `has` / `liveCount` 是同步的**，`start` / `state` / `events` / `files` 是 async（为将来换持久化存储留签名）。`subscribe` 一旦让出事件循环，刷新那一瞬间的进度就永久丢了。

这里不许出现 `node:http`、MCP、React、`process.argv`、`process.exit`，也不读报表模板/图标/配置——那些是宿主的事。
