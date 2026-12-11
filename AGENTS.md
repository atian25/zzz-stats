# AGENTS.md — 改这个仓库的 agent 读这里

这是**开发期**约定：给要改 `skills/zzz-stats/scripts/`、`assets/`、`config/` 的 agent 看。
`SKILL.md` 是**运行期**说明书（给宿主 agent 采集抽卡数据用），两边各管一边，不要把开发规则写进 SKILL.md。

## 开发期验收

- **被测 skill 必须在独立 session 或 sub agent 里跑**，不要在正在写它的那个会话里跑。
  - **怎样才算独立**：改 `skills/zzz-stats/scripts/` / `assets/` / `config/` 的那个会话只负责改，验证另开一个会话
    或 sub agent 去跑。同一个会话里「我在写它」和「我在用它」两套语义会互相污染。
  - **为什么**（这次真实发生过的，不是假设）：写 skill 的会话在 06:38:05 才 `turn/end: aborted`，
    但它在 06:36:11 和 06:37:19 还在往仓库写 `scripts/build-report.mjs` 和 `config/report.json`，
    留下一个跑不起来的半成品——`evaluateTags()` 引用了从未定义的 `groupBars()`，直接 ReferenceError。
    而且那几轮它自己的判断已经被两套语义带偏，绕了很大一圈才定位到根因是 SKILL.md §0
    把「采集期找浏览器」和「开发期截本地图」混成了一个入口。
  - **验证完怎么交接**：验证会话把结论带回来（exit code、实际渲染结果、像素/对比度实测值），
    改的会话据此决定是否提交；**两边不要各留一半改动**。
- 截图走 `node scripts/screenshot.mjs`（默认出 1440×900 与 1280×800 到 `docs/shots/`）。
  **不要**按 SKILL.md §0 的浏览器优先级去现拼 Chrome 命令行——那是采集期「找能扫码登录的浏览器」的语义，
  跟「截一张本地 HTML 的图」是两件事。`--user-data-dir` 脚本里已焊死，别再踩。
- **README 预览图走 `node scripts/screenshot.mjs --preview`，不要手截。**
  出的是 `docs/preview.png`：1440 逻辑宽、DPR 2、**固定高度**（当前实测 `2880×2382`，逻辑高 1191）。
  **固定高度截图，不是过滤内容**——用户原话「抽卡详情和代理人汇总都是按固定高度截图即可，
  不是让你过滤抽卡详情」。内容全在，截到高度就停，两栏受同一约束。
  名义高度默认 1200，`--preview-height <n>` 可覆盖；实际值会自动吸附到最近的「不切半行」位置（上下都试，取离名义值最近的）。
  **判据是行盒**（`getBoundingClientRect` 的整行，当前落盘实现就是这套）。
  两栏行底边**交集为空**（左栏行高 26 / 右栏 34，共享底边实测 0 个），所以「取两栏各自最近底边的较小值」那种写法是错的
  （1189 只保证左栏完整，它横跨右栏 1157~1191 那行）。但**交集为空不等于没有干净切点**：左栏相邻行之间有 3px / 5px 间隙
  （41 行里 3px 25 处、5px 15 处），右栏间隙恒 0、步长恒 34，「右栏某行底边落进左栏间隙」的高度就是干净的。
  这种高度**很稀疏**：绳匠A 在两栏都有行的区间（919–1769，851 个整数高度）里只有 **6 个**干净点（0.71%），
  绳匠B 是 **5 个 / 817**（0.61%），1000–1400 区间内**只有 1191**（绳匠B 只有 1055 / 1259）——
  必须逐像素搜索，不能靠公式算。（按整页算会数出 1011 个，那是假象：918 个落在详情区上方没有行的空白里。）
  **量几何前断言页面视口高 == 截图视口高（900）**，不等就中止：行盒坐标随视口高位移
  （同一份产物整页高 1000 视口 2271、900 视口 2171），拿错视口的坐标会得出相反结论。
  **量不到几何 / 行盒选择器量到空 / 上下都找不到安全切口，一律中止且不写文件**，
  不许静默按名义值硬截——那会安静地出一张切了半行的图，而尺寸自检永远拦不住。
  反向验证过的两条中止路径：`safeAt` 恒假 → 报「上下都找不到切口」且 exit 1、不写文件；
  选择器改错 → 报「没量到内容」中止。
  **注意：另有一版把判据改成了「墨迹信封」（文本 `Range.getClientRects` + `img` + 有背景/边框的块，
  每行合成一个信封），它**没有**合进 master，只存在于分支 `backup/ink-envelope-176a153`（提交 `176a153`）。
  那一版量出来是 1192 / 图 `2880×2384`，与当前行盒版的 1191 / `2880×2382` **只差 1px，两版都是零半行**。
  master 上落盘的是行盒版，文档里的数字（1191 / 2382 / 安全点 92）与它一致——**别按备份分支那版去改 master 的文档**。
  要切换判据的话，先把实现 cherry-pick 进来、重出预览图，再改文档，别反过来。
  **页面本身不定高**，只改截图范围，别去动 `.detail-body` / `.detail-list` 的 CSS。
  历史：曾用 `--detail-versions N` 隐藏后面的版本组，那是改内容、两栏深度不一致，已整个删除。
  隐私按数据集来源分流：产物里 `meta.synthetic === true`（`fixtures/` 里的模拟数据）**不打码**，
  截图前反向断言昵称/UID **不含** `*`；其余一切**强制打码到 2**，断言 `eye=2` 且昵称/UID 含 `*`。
  **没有标记一律当真实数据**（fail-safe），两条分支断言不过都中止、不写文件。
  以前这张图是手工截好随仓库带的，代码一路改而图停在旧版——很长一段时间里 README 上那张
  还是黄色折线、带「黄线＝累计不歪率」尾注、右轴 60% 的旧版本，没有任何东西会提醒你它过期了。
- **`SKILL.md` 里引用这张预览图必须用绝对 URL，不能用 `docs/preview.png` 这种相对路径。**
  skills.sh 的 skill 页是把 `SKILL.md` 的正文直接渲染出来的，相对路径在那里解析不到仓库文件，
  图会显示成坏链。所以写的是
  `https://raw.githubusercontent.com/atian25/zzz-stats/master/docs/preview.png`。
  默认分支是 `master` 而不是 `main`，写错分支同样 404。改图之后不需要动这行 URL，同名覆盖即可。
- **headless 的 `--window-size` 有 500px 最小宽度，窄屏验收必须靠 CDP 设备模拟。**
  脚本已改成 `Emulation.setDeviceMetricsOverride`，并在收尾自检里比对「页面自报 `innerWidth`」与标称宽度，
  不等就报 `⚠️ 不符` 并退 1。别退回 `--screenshot` + `--window-size` 的老写法：
  那样传 `--width 390` 截出来的是 500px 视口**裁掉右边**的图，尺寸看着对、内容却是假的。
  这个坑真实发生过——「窄屏过滤条被裁」一度被当成 CSS bug，其实是假视口造成的。
- **产物是「一个账号一个目录」：`output/<账号名>/{data/,report.html}`。**
  不传 `--out` 时产物落在**数据集目录的上一级**、名字固定 `report.html`。
  运行期数据集目录是 `output/<账号名>/data/`，所以 `--data output/<账号名>/data` → `output/<账号名>/report.html`。
  用户拿走 `output/<账号名>/` 这一个目录就能直接部署（数据 + 报表在一起），不用自己判断哪些文件配哪份报表。
  名字**不再带数据集后缀**（`report-<数据集名>.html` 已废弃），因为账号目录已经区分开了。
- **`--data fixtures/baseline` 时也不能往 `fixtures/` 里写产物。** 那种数据集不在 `output/` 结构里，
  改取该数据集 `meta.json` 的昵称，落到 `output/<昵称>/report.html`（昵称拿不到就用目录名）。
  过时的写法（`output/report.html`、`output/report-<数据集名>.html`）都不要再回来。
- 不要为了截图去 `session_search` 追截图里的外部链接或部署环境，与本次改动无关。

## 数据集（开发期就是 fixtures/）

`data/` 和 `output/` 是**用户运行期**的落点，落在用户自己的工作目录；仓库自己开发期的
测试数据在 `fixtures/`，跟 skill 本体分开。用户原话：「开发期，对我们来说就是一个 fixtures 目录的测试」。

- `fixtures/<数据集名>/` 一份数据集一个目录，`fixtures/baseline/` 与 `fixtures/multigold/` 平级，
  **这两个目录入库**（它们是开发基线，不是运行期产物）。
- 出图与采集都用 `--data` 显式指定：`--data fixtures/baseline`。
- **运行期兜底只认 `output/<账号名>/data/`，绝不认旧 `data/`，也绝不认 `fixtures/`。**
  不传 `--data` 时脚本只扫 `output/*/data/index.json`：恰好一份就用它，多份报错退出，
  没有就报「找不到数据集」。
  这条踩过：兜底一度写成依次看 `data/` → `fixtures/`，结果用户项目里只要有 `fixtures/` 目录
  （前端项目极常见）就会被读走，生成一份「数字看着正常但来自别的数据集」的报表。
  每扩大一处兜底就多一种这类事故，**别再往回加**。
  本仓库开发时靠 `--data fixtures/xxx` 显式指定，那条路不受兜底规则影响。
- **账号名安全化只有一份实现**：`skills/zzz-stats/scripts/datasets.mjs`。
  collect / save-in-page-json 用它决定**往哪写**，build-report / sync-icons / screenshot 用它决定**去哪读**。
  五处各写一遍必然漂移，而漂移的后果不是报错，是「写得进去、读不出来」。
- **fixtures 里的数据必须脱敏后再入库。** 这是公开仓库：`meta.json` 的 `uid` 是假值
  （`10000001` / `10000002`），昵称也用**中性占位名**（「绳匠A / 绳匠B」，不要写真实昵称）。真实 UID 永不入库——
  采集脚本写出的原始 `data/` 带真 UID，那整份目录在 `.gitignore` 里。
- **`baseline` 是对外展示基线，`multigold` 是测试数据。** README 头图（`docs/preview.png`）、发布说明、
  任何人看得到的图一律用 `fixtures/baseline` 出；`fixtures/multigold` 只用来验证多金分档（双金 + 三金，
  见 `report-rules.md` §8.1），**不拿来截图对外**。它的数字不好看是正常的，不代表报表有问题。
- **开发期验证一律在仓库外跑，不要把运行期产物落在仓库里。**
  实跑扫码、出报表这类验证要在仓库之外的临时目录（`--cwd /tmp/xxx`）做；
  如果图省事在仓库根直接跑，就会生成 `output/<账号名>/` 和 `.chrome-profile/` ——
  前者含真实 UID 与每金记录，后者缓存里还有登录态，两者虽然都在 `.gitignore` 里，
  但都是真实账号的凭据性残留，留在开发机上没有任何好处。
  **验证完清掉真实账号的残留**：`rm -rf .chrome-profile` + 删掉 `output/<真实账号名>/`，再
  `grep -rl "<真实UID>" .` 确认零命中。要留下看的产物就留在仓库外，不要顺手 `git add`。
- **但用 `fixtures/` 构建的产物不要删——它是交付给用户看的那份。**
  本机跑着 `python3 -m http.server 8899`（根目录 = 仓库根），用户点开的地址就是
  `http://127.0.0.1:8899/output/绳匠A/report.html`。删掉 `output/` 这个地址立刻 404，
  用户看到的就是「url 挂了」（真实发生过两次，都是我提交前 `rm -rf output` 导致的）。
  判据是**数据来源**，不是目录名：`fixtures/*` 构建出来的（`meta.synthetic === true`、
  uid 是 `1000000x`）可以留在 `output/` 里持续服务；真实采集出来的必须清。
  清理时**避开 `output/`**，要清临时文件就清 `docs/`、`/tmp`、`.chrome-profile`。
  每次改完源码**立刻重建一次**（`--data fixtures/baseline`），让地址始终是最新版——
  不要攒到最后一次性构建，那样用户中途刷新看到的是旧版或 404。
  用户原话：「删。回头我们开发期的时候，你在 fixture 目录搞」——开发期要的是 `fixtures/`，
  不是在自己仓库里产出一份运行期目录。

## 目录分层：skill 与用户工作目录

**这条改错过一次，改之前先看懂。** 脚本里有两个根目录，不要合并：

| 常量 | 指向 | 干什么 |
|---|---|---|
| `SKILL_DIR` | 脚本上一级，即 `skills/zzz-stats/` | **只读**。读 `config/report.json`、`assets/**`（模板/charts/图标/echarts）。图标缓存 `assets/report/icons/` 也写这里（它随 skill 发布） |
| `WORK_DIR` | `--cwd` 优先，否则 `process.cwd()` | **读写**。`output/`（账号目录 + 凭据临时文件）、`docs/`、`.chrome-profile/` 全相对它算 |

早期全用 `const ROOT = resolve(HERE, '..')`，把两者当同一个。skill 装到 `.agents/skills/zzz-stats`
之后跑构建，数据与产物会写进 skill 自己的目录——既被 skill 升级覆盖，`.gitignore` 的根锚定
规则也管不到，**含 UID 的抽卡记录会变成可提交状态**。改脚本时别再退回单根目录。

`--cwd` 必须同时支持 `--cwd value` 与 `--cwd=value` 两种写法，跟其他参数一样。

## React 报表 SDK（当前迁移）

用户明确要求使用原生 React 组件，不保留旧 DOM 脚本包装层。

- `packages/report-ui/core/` 是 ZZZ 专属数据口径与完整性校验；纯入口无 Node/React 依赖。
- `packages/report-ui/src/` 是原生 React 组件和 ECharts option；组件实例状态独立，禁止修改宿主 DOM/title。
- `packages/report-ui/node/` 负责包内资源读取、prepareReport 和自包含 React HTML 页面生成。
- DSH 与其他 React 宿主消费 `ZzzReport` 或完整流程 `ZzzStatsApp`；Express 与 CLI 消费 `buildReport`，扫码首页用 `buildLoginPage`。两种宿主使用同一套 UI。
- 登录 UI 是 `LoginPanel` + `CollectionStatus`，通过可注入 adapter 接收事件；HTTP/SSE 是默认适配器，DSH可替换通信。Cookie永不进入React状态。组件卸载退订/abort，不自行修改宿主路由。
- 服务首页现在使用React完整流程，完成后内联报表；旧server/app.js等仅留作迁移记录。
- 采集 SDK 仍独立，不依赖 React/报表包。报表包不依赖 Cookie/登录/HTTP 服务。
- 默认配置与图标现在由报表包持有；旧 skill assets/scripts 暂留迁移回归基线，不是新功能修改入口。
- 下方旧经典脚本顺序/占位符规则仅用于旧产物回归；React 页面不再通过 core-inline + charts.js 装配。
- 当前 React baseline 预览实测 2880×2518（逻辑安全切口1259），不是下方历史2382。本轮图与实现同步更新。
- 新报表包尚未发布且 private:true，仅Git/workspace可用；外部skill安装待正式发布，禁止把本轮Git提交当作npm发布。
- 新数据接口异常不得回显上游凭据或本地路径；图标ID必须数值白名单且在读盘前校验目录范围。安全回归见 packages/server/test/test-privacy.mjs。
- **图标有三种取法，默认 `cdn`；三者的 key 形状不同，消费端一致。**
  `prepareReport({ icons })` / `buildReport({ icons })` 的 `icons` 取 `'cdn'`（默认）或 `'inline'`；
  第三个是 `iconUrls`（HTTP 宿主专用，优先级高于 `icons`）。

  | 模式 | 触发 | key | 值 | 体积 |
  |---|---|---|---|---|
  | `cdn`（默认） | 不传 | `dir/id` | 数据里的米哈游 CDN URL | ~1.4 MB，需联网 |
  | `inline` | `icons:'inline'` / CLI `--inline-icons` | PNG 字节 sha1/16 | `data:image/png;base64,…` | ~2.3 MB，自包含 |
  | `iconUrls` | 宿主传函数 | sha1/16 | `/api/icons/<sha1>.png` | 交给宿主托管 |

  **为什么默认改成 cdn**：绝大多数场景是「当场打开看」（本地服务、宿主内嵌），后端本来就在线，
  内联那 ~964 KB base64 没有收益；只有「要把 HTML 发出去」才需要自包含，那是显式动作。
  实测 `fixtures/baseline`：cdn 1409 KB / inline 2373 KB（省 41%），gzip 446 KB / 1179 KB（省 62%）。
  **不要**把默认改回 inline，也**不要**删掉 `--inline-icons`：前者让日常产物平白大一倍，
  后者会让「发出去」这条需求失去出口。

  **key 形状变了不等于要改消费端**：core 只把 key 字符串贴到 `avatarKey` / `iconKey`，
  `report.icons[key]` 取值，渲染层当 `<img src>`。所以 cdn 与 inline 的 key 完全不同也能共存
  （`test-icon-modes.mjs` 断言两者的**引用处数**一致、都无悬空 key；表大小不同是正常的——
  inline 按字节去重，cdn 按 `dir/id` 计数）。

  **图标 id 白名单对三种模式都成立**：`assertIconId` 必须在 `prepareReport` 入口处、
  在两条分支之前执行。以前这条只挂在 inline 的 `iconPath()` 里（它拼文件路径所以要挡穿越），
  换成 cdn 默认后就会漏——cdn 虽不拼路径，但 `item_id` 会成为产物里的 key。
  **校验一旦只挂在某条路径上，换默认模式就等于把门拆了**（`test-privacy.mjs` 抓到的真问题）。

  **server 仍走 `iconUrls`**（本地内容寻址路由），不是 cdn：服务要能在米哈游 CDN 不可达时也正常出图，
  且 `/api/icons/<sha1>.png` 可 immutable 长缓存。别再给它内联 base64。
- 产物模板只留 `zzz-report-data`：`zzz-stats-payload`（原始 13 文件）没有任何消费者，已删。`--preview` 的 privacy 判定按 id 取块，不靠「第一个 JSON 脚本」。

## 改动的分工

- 改口径 / 阈值 / 称号 / 文案 / 配色 → 只改 `skills/zzz-stats/config/report.json`。
- 改算法（口径）→ `skills/zzz-stats/assets/report/core.js`，并同步 `docs/report-rules.md`。
  **纯 JS，Node 与产物里的浏览器跑同一份源码**（产物里是它的构建期转换版，见
  `scripts/core-inline.mjs`），不许出现 `node:` / `process` / `fs` / `require` / `import.meta`
  （`test-core-pure.mjs` 会 grep）。**只**有 `scripts/build-report.mjs` 这一个外壳（build 内核在 `scripts/build.mjs`），
  口径**不许写在外壳里** —— 写进去就只在构建期生效，产物里现算的那份没有。
  改完除了 `test-core-pure.mjs`，还要跑 `test-report-browser.mjs`：转换环节坏了 Node 端毫无反应。
- 改视觉 → `skills/zzz-stats/assets/report/charts.{js,css}` / `assets/report/template.html`，
  并同步 `docs/report-rules.md` §2–§6 **和 `SKILL.md` 的「产物里有哪些交互」表**
  （那是宿主 agent 读的唯一入口，漏了等于用户看不到新行为）。
- 改了 `config/report.json` 或 `assets/report/icons/` → **不用再跑任何清单脚本**（那两份静态副本
  已随粘贴面板一起删除，见下），重跑构建即可：配色与文案在构建期注入，图标在构建期编码内嵌。
- **「改配置就生效」是硬约定**：不要在 CSS / JS 里另写一份硬编码色值。

- **算法分层：采集进 `packages/sdk/`，报表留 `skills/zzz-stats/scripts/`。**
  判据是「**它依赖 skill 资源吗**」，不是「名字里有没有 lib」：
  - **`packages/sdk/`（只放采集）**：`collect.mjs`（采集编排）、`login-node.mjs`、
    `login-browser.mjs`、`transport-node.mjs`、`qr.mjs`、`drivers.mjs`、`qr-wait.mjs`
    —— 全是登录/取数/二维码编码，**不读任何 `assets/`**。
    `drivers.mjs` / `qr-wait.mjs` 跟着走是因为 `login-browser.mjs` 静态依赖它们
    （不是为了「都在 packages 下」凑数），且它们自身不读 skill 资源。
  - **`skills/zzz-stats/scripts/`（报表渲染器）**：`build.mjs`、`core-inline.mjs`、`template-tokens.mjs`
    —— `build.mjs` 有 **9 处**读 `assets/report/template.html`、`charts.{js,css}`、`core.js`、
    `icons/`、`assets/vendor/echarts.min.js`。它是**这份报表的渲染器**，不是通用 SDK；
    搬到 packages 只是把耦合换个地方，还得再加一套资源注入参数。
  - **两个出口别混**：`packages/sdk/index.mjs` **没有** `buildReport`；
    要出报表从 `skills/zzz-stats/scripts/index.mjs` 引。
  - **配置与资源的给法也不同**：`collectData()` **不接收 cfg**，SDK 内置采集协议表；
    外壳的报表配置只用于展示与完整性校验，不能传回 SDK；
    `buildReport({ files, cfg })` 的 `cfg` 可选，不传就自己读 `config/report.json`
    —— 它就在 skill 里，`SKILL_DIR = resolve(HERE, '..')` 天然正确。
  `scripts/collect.mjs` / `scripts/build-report.mjs` 只解析参数、调 SDK、落盘、打日志、定退出码。
  四条别破坏：
  - **SDK 不保存采集产物和凭据中转文件**（只返回 `files: Map`），文件读写与 stdin 在 CLI 输入适配器；浏览器 profile 由调用方决定位置及生命周期；
  - **SDK 不读 `process.argv`、不调 `process.exit`**；`buildReport()` 的 `fatal` 是返回数组；
  - **口径不许写在外壳里**，写进去就只在构建期生效，产物里现算的那份没有；
  - **SDK 不做通道降级**。公共面只有 collectData/login/collect/encodeQrDataUrl/SdkError；
    channel 选择 node/browser，login.method 选择 qr/sms，不自动换通道、不替消费者决定重试。「node 失败就切 browser」这种策略只在
    `scripts/collect.mjs` 里（判据是「用户有没有显式传 `--transport`」）。服务端将来可能
    策略完全不同，写进 SDK 就等于替所有调用方做了决定。`packages/sdk/test/test-sdk-transport.mjs` 会拦。
- 改 `packages/sdk/login-node.mjs` / `packages/sdk/transport-node.mjs` → 那是**私有接口的逆向结论**
  （`x-rpc-app_id` / cookie 名 / `game_biz`）。改了会静默失败（回业务错误码，不是「接口不存在」）。
  出问题按这个顺序怀疑：app_id → cookie 名 → game_biz。别先怀疑网络。
- **`packages/server/serve.mjs` 是「HTTP 外壳」：只调 core-service 与 SDK、不改它们。**
  本地 Web 服务（`node packages/server/serve.mjs`，默认 `0.0.0.0:3000`），
  浏览器里走完「扫码 → 取数 → 出报表」。它是**多人同时用**的服务，不是单人玩具。
  采集编排（run 表、登录/取数、事件、复用、TTL）在 `packages/core-service`，见下。
  七条约束，改之前先看：
  - **前端与后端同目录（`packages/server/`），不内联进 serve.mjs。**
    `index.html` / `app.js` / `style.css` 三个文件与 `serve.mjs` 并排放在 `packages/server/` 下。
    （这条一度被定成「全内联单文件」，用户明确撤销了：仓库惯例是拆出去。
    前端只提供三个白名单资源，路径用**固定表**而不是拼接 —— 拼接会让
    `/assets/../../skills/zzz-stats/scripts/build.mjs` 把源码吐出去。
    这三个文件不随 skill 分发，所以不放进 `assets/`。）
  - **「零 npm 依赖」只对 skill 本体成立，不对服务成立。** 这条也被用户撤销了：
    本服务是本机开发服务，不需要守；能用内置模块解决就用内置，但不必为此自我设限。
  - **多人隔离：每个 run 独立，按 runId 取自己那一份。** 不要再引入任何全局单例
    （上一版 `currentRun` + `startRun()` 里 `cancelRun(前一个)` 会让第二个人把第一个人的扫码顶掉）。
    `/api/events?runId=`、`/report?runId=`、`/api/state?runId=` 都必须带 runId；
    **`/report` 不带 runId 返回 400，绝不猜「最近一个」** —— 猜了就让 A 看到 B 的报表。
    并发上限（`--max-runs`，默认 8）满了返回 503，**不踢掉别人的 run**。
  - **报表不落盘，只在内存；而且 `/report` 每次请求都现渲染，不缓存 HTML。**
    run 上存的是**原始采集数据**（core-service 里的 `run.files`），
    `/report` 拿它现调 `buildReport()`（实测 22ms）。
    用户定的规则：「http server 就读取数据然后渲染，这时候如果改了模版，
    理论上用之前的 json 数据能看到最新的」。
    **别把 HTML 预构建后存回 run 里**——那条走过一次，后果是改了模板/口径后，
    刷新同一个 runId 看到的还是旧样子，只能重新扫码（白费一次登录）。
    **`config/report.json` 也必须每次现读**（`readCfg()`），不能在进程启动时读成常量：
    那样改标题/配色要重启服务才生效，而重启又会清掉内存里所有 run。
    出过「半新半旧」的怪症状——`core.js`/`charts.js` 现读所以新逻辑生效，标题却是缓存的旧值。
    **不要写 `output/`**：多人同时用会互相覆盖（同名昵称 → 同一个账号目录），
    而且这个服务的语义是「当场看一次」；归档是 CLI 的事。
  - **`collectData()` 返回的 `files` 不含 `meta.json`**（它是单独的 `meta` 字段）。
    内存直通时必须先 `ordered.set('meta.json', result.meta)` 再交给 `buildReport()`
    （实现在 core-service 的 `execute()` 里），
    否则报表里昵称/UID 全空 —— 产物照样构建成功、`fatal` 也空，只是页面上没账号信息。
    CLI 是写盘时手动补的，服务这里同样，**这条已经漏过一次**。
  - **走纯 Node 路（`transport: 'node'`）且服务里不降级**，失败把真实错误显示在页面上；
    降级策略仍然只在 `scripts/collect.mjs`。**凭据不进日志、不进 SSE**（ticket / Cookie / set-cookie）。
  - **`scripts/build.mjs` 内嵌的原始 JSON 必须用 `fileMap`，不能用入参 `files`。**
    入参可能是 Map，而 `JSON.stringify(map)` 是 `{}` —— 构建全绿、Node 口径也对，
    只有打开产物才崩（`Cannot read properties of null (reading 'type_stats')`）。
    CLI 一直传对象，所以这个 bug 只在服务/用例传 Map 时显形，是 `serve.mjs` 的浏览器验收抓到的。
  - **`hidden` 属性必须真的藏住 —— 别让作者样式盖过 UA 样式。**
    UA 的 `[hidden] { display: none }` 是**浏览器默认样式**，作者样式里任何一条
    `display: inline-block` 都能盖过它（作者样式优先于 UA 样式）。`.btn` 正是 `display: inline-block`，
    所以 `reissueBtn.hidden = true` 之后**属性是 true、按钮还在屏幕上**。
    `style.css` 现在有一条全局 `[hidden] { display: none !important; }` 兜住这件事，
    **不要删**。遮罩验收时我断言的是 `btn.hidden`（属性）所以全绿，截图里按钮还亮着 ——
    **断言 `hidden` 之后的东西要测 `getComputedStyle().display` 或 `getBoundingClientRect().width`，
    不能测属性。**
  - **扫码之后必须让二维码失效**（用户原话：「免得下面还在处理，上面还以为需要扫码」）。
    判据用**后端实际推的阶段名**，`app.js` 里 `PRESCAN_STAGES` 是白名单
    （`申请二维码` / `二维码已生成，等待扫码`），**其余任何阶段一律当扫码之后**。
    做成白名单而不是黑名单：后端以后多推一个阶段名，黑名单会漏遮，
    白名单只会多遮一次（遮着远比让用户重复扫好）。
    新版入口是**双人通讯卡片**：扫码之后二维码直接换成绳匠头像，不再开弹窗；
    失败时码留在原位但 `blur + brightness + opacity` 失效、**停掉转圈**（转圈＝仍在处理），
    过期后原位出现「刷新二维码」。**不要把二维码弹窗加回来，也不要恢复底部整宽 CTA。**
  - **入口是四态双人卡片：idle / connecting / syncing / linked（不再挂英文状态标签）。**
    **四态只有一个头像尺寸**：`--duo-slot` 72 / 64 / 56 / 52（≤860 / ≤560 / ≤380 依次降档），
    不再按状态收缩。早先 idle 120、linked 72 的写法让「初始化前后头像大小不一样」
    （用户原话「都按小的那个来吧」），App 侧那段 `syncing` 覆盖也跟着删了——
    要改大小只改报表包的 `src/login.css`，不要在宿主里再盖一层。
    未关联时那一行「开启专属调频档案」**必须是胶囊按钮的样子**（金底 + 小箭头 + hover 发光），
    只是一行金字会被当成说明文字。它的竖向留白靠 `box-shadow` 扩散画，**不要用 padding 或负 margin**——
    `login-browser.mjs` 的 `name row top` 断言会当场挂（踩过一次）。
    左代理人、中问候、右绳匠，**四态共用同一副骨架**，变化只发生在右格
    （关联入口 → 二维码 → 绳匠头像）与连线状态；不要做「头像从中间挪到左侧」那种跳位。
    **左右两列是同一副 Grid 行轨道**（`.zzz-login-duo-person` / `.zzz-login-duo-right`
    的 `grid-template-rows: var(--duo-slot)` + 同一 `--duo-row-gap`）：头像中心对齐、
    名字同一基线都是布局本身保证的，**不要退回两列各自垂直居中**——那样二维码或
    文案长度一变就错位。`--duo-slot` 是唯一头像尺寸来源（四态同一档，窄屏只降档），
    左右两列永远等宽（`1fr ... 1fr`），四态切换不横移。
    **卡片高度完全由内容决定**：`min-height: 360px` 已经删掉（它让卡片下半截全空），
    不要再加固定高度或占位容器（高度随一档头像缩小了，旧的三位数实测值已作废）。
    删掉的冗余元素**不要加回来**：`代理人`/`开启专属调频档案`/`AWAITING LINK`/
    `SIGNAL LINKED`、卡片外的轮播控件（箭头 + 圆点 + 独立随机按钮）。
    唯一的随机入口是**连线正中央的 Shuffle 图标**（`.zzz-login-duo-shuffle`，
    黄色无背景无边框，`title="随机通讯"`）；扫码与同步期间它 disabled（不换人）。
    **连线长在中间列里**（`.zzz-login-duo-center` 里 copy 在上、bridge 在下），文案永远
    压在连线上方；未关联灰虚线、扫码/同步金色流动、已关联金色实线（低亮度）。
    **扫码态右侧只有两行：二维码 + 一行 meta**（`米游社 App · 有效期 mm:ss` 后面跟两个 **图标**
    按钮：刷新 / 取消）。**操作必须是图标，不能是文字按钮**——过期时多出一个「刷新二维码」
    文本会把这一行挤成两行，卡片跟着长高、整页跳一下（用户原话「刷新时间出来后，
    取消扫码还是换行了」）。这一行与左侧名字行同高，idle ↔ 扫码卡片高度保持 198
    （`login-browser.mjs` 有 `idle→scanning keeps the card height` 与
    `expired QR meta stays on one line` 两条断言）。
    同步进度条（`sync-bar`）才贴卡片底部；
    **「更新档案」是贴在绳匠头像右下角的小图标**（`.zzz-login-duo-badge`，22×22 圆形，
    `title`/`aria-label` 都是「更新档案」），**不要再变回名字下方的文字链接**——它会把卡片顶高一行。
    **绳匠头像来自米游社 BBS 资料接口**（`bbs-api.miyoushe.com/user/wapi/getUserFullInfo?uid=<aid>`，
    字段 `avatar_url`；实测 `uid=aid` 有数据、`uid=mid` 回 `retcode -502`，别把两个 id 弄反），
    Node 登录时顺带 best-effort 取一次：**取不到不能影响登录**（回 null）、**只放行米哈游
    CDN 的 https 地址**（它会变成 `<img src>`，任意 URL 等于一枚追踪像素）。
    游戏侧接口（getUserGameRolesByCookie / 抽卡记录）没有头像字段，`meta.json` 里也没有，
    所以流程图里 `account` 事件必须带 `avatar`，UI 才拿得到；
    仍拿不到时用**昵称首字**当徽记（`.zzz-login-duo-initial`），不要留一个空的人形圈。
    隐喻类文案（UID/称号/统计）在卡片里一律不重复，它们已经在下方的档案里。
    下方「那些与你相遇的瞬间」未解锁时是**示例档案**（两个 Tab，`ZzzReport` 真组件渲染，
    明示「示例档案」），解锁后整块换成真实档案；不要退回静态截图。
    **「分享档案」入口已按用户要求拿掉**（`onShare` 一并删除）：解锁态上方不再有任何标签行，
    要恢复时把按钮与宿主侧的分享回调一起加回来，别只加一半。
  - **入口页按四个状态验收，不按单个静态画面验收。**
    `packages/report-ui/test/login-browser.mjs`（fixture 驱动、真实 Chrome、不连 3000）跑完
    idle → scanning → syncing → unlocked，除了右格内容与按钮，还断言**几何**：
    左右头像同宽同高、中心 y 对齐、名字基线一致、Shuffle 落在连线正中央
    （`checkAlign()`）。上下位移的入场动画不许挂在头像上（会在这 240ms 里破坏对齐），
    `.zzz-login-duo-person` 只淡入不位移。窄屏用 CDP 设备模拟（见上条），
    别用 `--window-size`；改文案不算契约，别为文案写断言。
- 任何改动后跑 §8 回归基线与 §9.3 验收，确认控制台数字与截图。

### `packages/sdk/`：采集 SDK 的公共契约

本目录只负责登录、采集和二维码编码，不依赖 skill 的配置、模板或图标。公共契约读 `packages/sdk/docs/api.md`，协议排查经验读 `packages/sdk/docs/implementation-notes.md`。

- 根入口只导出 `collectData`、`login`、`collect`、`encodeQrDataUrl`、`SdkError`，package exports 只留 `.`。测试可以直引内部模块，不因此增加公共出口。
- 参数按 `channel: node|browser` 与 `login.method: qr|sms` 两个维度组织；无效组合在 I/O 前拒绝。SDK 不接报表 cfg。
- `onQr` 只传 `{ dataUrl }`，两通道 await；TTL 与状态通过 progress 表达，不添加宿主 UI 参数。
- 公共结果统一为 13 个响应键的 files 与单独 meta；session 的 channel/gameUid/region 只读。不能用米游社账号 ID 冒充游戏 UID。
- 自动驱动回退与采集通道降级是两回事；SDK 不在 Node 失败后改走 browser。
- CDP 永远新建自己的 target，close 只关闭自己的 target；不能征用已有页面。只终止自己 spawn 的 Chrome，借入连接不能杀进程。close 幂等，SIGTERM 后 SIGKILL 兜底，等退出后返回。
- CDP URL 透传 host/port/协议，不静默改连本机。远端断连、创建无响应和已发副作用的限制按 api 文档说明，不作绝对保证。
- 取消检查覆盖网络、响应体、输入回调和驱动等待；取消不阻碍必要的资源清理。
- 已知错误按 SdkError 分类。cur 请求仍保留宽泛容错，不把空列表当成错误证据；变更此策略需要单独讨论。
- 日志、事件和报错不得带 Cookie、token、ticket 或验证码。
- 验证从仓库根运行（数字以实际输出为准）：`test-sdk-transport.mjs`、`test-qr.mjs`、`test-package-exports.mjs`、`test-driver-injection.mjs`、`test-cdp-resources.mjs`、`test-cdp-chrome.mjs`（需 Chrome）、`packages/server/test/test-sdk-integration.mjs`。
- **skill 对 SDK 的依赖必须写成可发布的版本号（如 `"^0.1.2"`），不能写 `workspace:*`。**
  `npx skills add` 只复制 skill 目录本身、不复制仓库的 `packages/sdk`，workspace 协议装到别处必然 `ERR_MODULE_NOT_FOUND`。
  仓库内仍用本地源码：靠根 `pnpm-workspace.yaml` 的 `overrides: { '@atian25/zzz-stats-sdk': 'workspace:*' }` 链接回去，
  **改 SDK 版本号后要同步升 skill 的依赖范围**，否则仓库内链接的版本对不上声明。
- **skill 的脚本不许 import `packages/sdk/` 的内部模块。** 用户装完只有 skill 目录，
  任何 `../../../packages/sdk/xxx.mjs` 都会在真实安装环境里直接崩。需要的小工具就在脚本内自带一份。
- 真实 Chrome 验证使用 `test/test-cdp-chrome.mjs` 的独立端口/profile，**不连接用户日常 9222**。退出后确认自己启动的 PID 不存在、端口释放，只清理本次创建的 profile。不要把假网络通过写成真实账号扫码/短信已验收。

### `packages/core-service/`：采集运行内核（宿主无关）

一次采集的编排只有一份：run 表、登录/取数流程、进度事件、登录态复用、TTL 回收、`redact()`。
`packages/server`、TRAE App、DSH 都是它的薄适配层，**不要在任何宿主里重写这套流程**。

- **这里不许出现 `node:http` / MCP / React / `process.argv` / `process.exit`**，也不读报表模板、图标与配置。
  宿主需要的一切靠注入：`sdk`（`login`/`collect`）、`validate`（采集完试构建一次，返回 `fatal`）、
  `sessions`（要不要复用登录态）、`logger`。
- **不注入 `sessions` ＝ 关闭复用**（TRAE App 就是这样：每次扫码）。这是策略差异，不是能力差异；
  本地服务注入 `createSessionStore()` 才拿到「同一个标签页不重扫」。
- **`validate` 只校验、不保存产物。** 真正渲染发生在宿主每次取报表时——`run` 上存的永远是原始数据。
  把它换成「预先渲染好存起来」就等于让改模板对已采集的 run 失效（这个坑踩过一次）。
- **读接口是 async（`start`/`state`/`events`/`files`），`subscribe`/`has`/`liveCount` 是同步。**
  async 是为将来换持久化存储留签名；同步那三个是硬要求：`subscribe` 必须在与 `emit` 同一个 tick 里
  完成「补放历史 + 挂监听」，中间让出事件循环就会丢掉刷新那一瞬间的进度。
- 并发上限满了 `start()` 返回 `{ ok: false, code: 'busy' }`，**不踢掉别人的 run**。
- 测试 `packages/server/test/test-sdk-integration.mjs` 现在**直连 core-service**（真实 SDK + 假 fetch），
  不再从 `serve.mjs` 里抠源码切片——切片找不到标记时就是空串，vm 跑空脚本照样「通过」。
- **这个包是发布出去的**：npm 公开包 `@atian25/zzz-stats-core-service`（`private: false`，`publishConfig.access: public`）。
  所以仓库外的宿主（DSH 等）能装到它，别在宿主里重写 run 表/事件/登录态复用/`redact()`。
  宿主依赖它要写**版本号**（同 sdk 规则，不能 `workspace:*`），注入契约见 `packages/core-service/README.md`。
  它**没有运行时依赖**（`sdk`/`validate`/`sessions`/`logger` 全靠注入），加依赖前先问「这是不是宿主该给的」。

### `packages/server/`：本地 Web 服务

服务是 core-service、SDK 与报表渲染器的消费者，只调公共接口，不把服务策略写回它们。使用说明与排查经验见 `packages/server/README.md`。

- 前端 serve 与 index.html/app.js/style.css 同目录；前端不内联进后端，也不混入 skill 的报表资源。
- 每次 start 创建独立 run，QR、事件、进度与 HTML 按 runId 隔离；不能用全局 currentRun，不能启动新任务时取消其他用户。
- **登录态复用只按 `sessionId`（浏览器标签页）走，绝不做全局缓存。** 服务里走 `login()` + `collect()` 两步而不是 `collectData()`——后者在 finally 里 `session.close()`，Cookie 用完即毁，第二次必然重扫。复用范围由用户定死：「同一次浏览器会话内」。前端用 `sessionStorage` 存 `sessionId`（关标签页即失效），经 `x-zzz-session` 头传；服务端按这个键存 session（实现已进 `core-service` 的 `createSessionStore`）。**任何形式的「最近一次登录」槽位都不许加**：这个服务多人同时用，有了它 B 点一下就能不扫码看到 A 的数据。复用命中时不再申请二维码；复用失败（`AUTH_EXPIRED`／-100）丢弃登录态、**回退扫码一次**，不能把过期显示成死错误，也不能无限重试。
- 按 run 读取的接口必须带 runId；缺失返回 400，不猜最新账号。并发上限满时返回 503，不踢掉旧 run。
- 只用 `channel: 'node'`，服务里不降级；SMS、浏览器策略与落盘归档是 CLI 的事。
- 采集与 HTML 只保存在 run 内存中，结束后按 TTL 释放，不写 output。files 的 13 个键外要补 result.meta 为 meta.json 再交给 buildReport。
- ticket、Cookie、set-cookie、token、验证码不进日志/SSE；不能把已登录 session 序列化交给前端。
- 静态路由用固定白名单，不从 URL 拼本地路径。预览图缺失时按现有 204 降级，不暴露源码或目录。
- 默认 host 为 0.0.0.0，局域网可访问；本机使用应显式传 127.0.0.1。runId 是定位符，不是成熟的访问鉴权，不把本地开发服务当公网安全产品。
- 首页不自动申请二维码，也不接最近一次运行；点开始才创建本次 run。二维码生成与倒计时使用 SDK progress 的 TTL，不自行补硬编码兜底。
- 扫码后的阶段给 QR 盖遮罩，藏掉换码按钮与倒计时；失败后停止转圈。判断按实际阶段白名单，不靠计时器猜。
- 首页图高按视口减非图预算计算，保留可读下限与上限。改 padding 时重新量预算，检查媒体查询顺序和跨断点单调性；极矮窗口可以滚动，不为塞首屏裁掉说明。
- 先跑 `node packages/server/test/test-sdk-integration.mjs`；涉及交互/样式再独立浏览器验收两人隔离、QR 遮罩与笔记本/窄屏布局。验证另用独立端口，不重启用户当前服务。
- 任何改动后跑 §8 回归基线与 §9.3 验收，确认控制台数字与截图。

### `packages/trae-app/`：TRAE App（宿主之四）

把「扫码 → 取数 → 看报表」搬进 TRAE 宿主。**没有新口径**：编排还是 `core-service`，
采集还是 `sdk`，报表还是 `report-ui` 的 React 组件 `ZzzReport` —— 这里只多一层宿主适配。

- **它不在 pnpm workspace 里**（`pnpm-workspace.yaml` 有 `!packages/trae-app`），用自己的
  `package-lock.json` 和 npm 安装的 `node_modules`：云端只认 npm 锁文件，混进 workspace 就会
  出现「本地跑得起来、发布包里是另一份依赖图」。
- **登录态按浏览器 token 复用，但不是全局缓存**：`src/runs.ts` 给 core-service 注入
  `sessions` 存储，键是页面带来的 `x-zzz-session`（subject），内存里放 SDK 的 session（含 Cookie，
  不出服务端）；同时用 `src/tickets.ts` 签一张 **AES-256-GCM 加密票据**下发，页面存 localStorage，
  下次点「开启」带回来，服务重启后也能复活，`AUTH_EXPIRED` 时内核会自动换新码。
  换浏览器 / 清 localStorage / 票据过期（1 天）= 新身份，照样扫码；
  票据的 AAD 绑定 token，搬到别的会话解不开。**不要改成全局「最近一次登录」槽位**：
  那样 B 点一下就能看到 A 的抽卡记录。
  密钥取环境变量 `ZZZ_TICKET_KEY`（32 字节 hex/base64）；没配就每个进程随机一把，
  票据在重启后失效（行为退回「每次都扫码」，不报错）。
- **页面只有一条通道：同源 HTTP `/zzz/*`，宿主内外完全一致。**
  这个 App 本来就是一个 Node 服务，宿主里只是多了一个 MCP 客户端用来跟 bot 对话，
  采集链路（二维码、进度、报表）没有理由分成两套。以前那套「宿主走 `callTool`、
  浏览器只给只读预览」的分法是错的：浏览器里点一下只会得到「请从 TRAE 打开」。
  身份来自**页面自己生成、存在 localStorage 的会话 token**（请求头 `x-zzz-session`，
  subject = `web:<token>`）。**不要改回 cookie**：宿主 iframe 的 origin 是
  `trae-mcp-app://<instance-id>`，与站点不同源，跨源请求既不带 cookie 也要过 CORS 预检——
  实测就是「一直转圈」，客户端控制台里有 `blocked by CORS policy: Response to preflight request`。
  所以 `server/browser.ts` 必须在 `/zzz` 上回显 `Access-Control-Allow-Origin`（含
  `Access-Control-Allow-Headers: content-type, x-zzz-session`）。因为没有环境凭据
  （不认 cookie），回显任意 origin 是安全的，也不会有 CSRF。
  路径还**刻意不放在 `/api` 下**：框架会把 `/api` 前缀整段交给 TRAE 网页登录。
- **宿主里多一步 `zzz_attach_run`**：页面采集用的是 cookie 身份，对话侧只能用 TRAE 账号身份读，
  所以宿主里的页面在 `onComplete` 时把这条 run 挂到当前账号上（`runs.attach()`），
  「登录（扫码）完再对话」才成立。浏览器里没有 MCP 客户端，这一步自然跳过。
- **宿主里刷新不能靠页面存储**：iframe 的 origin 是 `trae-mcp-app://<实例 UUID>`，每次打开/刷新
  都会换一个，localStorage / IndexedDB 随之全部清空（浏览器是固定 https origin，没有这问题）。
  所以「刷新后数据还在」只能走账号侧：`runs.attach()` 记下那次采集用的页面 token，
  页面挂载后调 `zzz_resume`（app-only）拿回 `{runId, status, session, ticket, account}`，
  把 token 写回内存与 localStorage，再按 `runId` 取报表。
  **不要把这个恢复做在 IndexedDB 里**——宿主里那份存储下次 origin 一变就找不到了；
  也**不要**因为 localStorage 读不到就当成新用户，那样连登录态和 run 归属一起丢。
  边界：run 只在服务端内存里活 30 分钟，进程重启或超时就只能重新同步。
  **IndexedDB 缓存只在浏览器里写**（`web/cache.ts` 的调用方按 `client` 分支）：宿主 origin 一变，
  写进去的报表副本既读不到也删不掉，刷几次就白占 MB 级磁盘——宁可没有，也不要孤儿数据。
- **恢复出来的档案走 `initialReport` / `initialAccount`，不要再当示例（`sampleReport`）用。**
  示例态没有账号身份：顶部右格会退回「开启专属调频档案」的空入口，刷新后看起来像掉了登录
  （用户原话「刷新页面后，看不到上面的头像」）。账号身份（昵称 / 游戏 UID / 头像）
  由 `zzz_resume` 从登录会话或票据里取，浏览器侧则随报表一起写进 `web/cache.ts`
  （**报表的 `meta` 没有头像字段**，只存报表就一定会丢头像）；`onComplete` 的第二个参数
  因此带 `account`。`initialAccount.avatar` 与采集事件同一条白名单：只放行米哈游 CDN 的 https 地址。
  两个 prop 允许**晚到**（宿主等 `zzz_resume`、浏览器等 IndexedDB）：组件只在「还空着」时合并，
  已经在扫码/同步的流程不会被顶掉。
- **发起 / 扫码 / 取消只认请求里的 `subject`**（`packages/core-service` 之外的这一层自己做）：
  `runId → subject` 存在 `src/runs.ts` 里，`start` / `poll` 的本人数 / `progress` / `cancel`
  都先过 `owned()`；run 被 TTL 回收后归属记录一起清掉。**绝不接受参数里的 userId。**
- **二维码只回给本人，已完成的报表按 runId 可读**：`GET /zzz/report` → `sharedReport()`
  **不校验归属**（历史设计，为的是「链接即凭证」）；但**扫码中的事件（含 `qr`）与进度
  仍然只回给发起人**（`sharedPoll()` 只回状态、不回事件），否则别人能扫到 TA 的登录码、
  把他的 run 变成自己的数据。页面按 `poll.owner === false` 显示成只读。
  **页面上的 `#run=` 锚点已删掉**（跑完不会自己清，刷新后点「更新档案」会把旧报表重放一遍）：
  现在每次点入口都开新的一单，刷新后的恢复只走 IndexedDB / `zzz_resume`。别再把它加回来。
- **对话侧只剩 `zzz_start_scan` / `zzz_query_run` / `zzz_get_summary` / `zzz_cancel_run`**，
  全部过归属检查。`zzz_start_scan` 现在**只负责打开面板**（返回 `runId: null`）——
  扫码在页面里完成，模型无法替用户展示二维码。`zzz_query_run` / `zzz_get_summary`
  的 `runId` 可省略，默认读该账号最近一次同步（`zzz_attach_run` 会把它记到 `latest` 上）。
  摘要是 ≤2KB 的文字，别把整份 report 塞给模型。
- **App 直接用 npm 上的 `@atian25/zzz-stats-core-service`，不再放 vendored 副本。**
  以前 `src/vendor/core-service.mjs` 是手工 `cp` 的，上游改了要记得再 `cp` 一次并同步 `.d.mts`；
  漏同步的症状是**静默丢字段**（上游加的 `avatar` 没进 App，卡片退到昵称首字兜底，不报错不告警）。
  那个包**不带类型**，类型在 `src/types/core-service.d.ts` 手写声明——上游加了事件字段，
  这个声明也要跟着加，否则同样的静默丢字段会以另一种方式回来。
- **米哈游 CDN 的图标不能靠「声明 CSP」放行，必须走本站点同源路由。**
  页面资源跑在 `trae-mcp-app://` 沙箱里，宿主默认 `img-src` 只有
  `'self' data: blob: <站点 origin>`，CDN 图标会被整批拦成破图；但把域名写进
  `ui.meta.ui.csp.resourceDomains` 会被客户端的策略引擎判成 **`policy_denied`（`reason: load`）**，
  应用**直接打不开**（v9 事故，客户端 `renderer.log` 的 `[TraeApp runtime failed]` 有原文）。
  现在的实现：`scripts/sync-assets.mjs` 把 120 张 PNG 构建期内联成 `src/vendor/icon-bytes.ts`，
  `server/main.ts` 的 `routes` 出 `GET /icons/:dir/:id.png`，report 的 `icons` 值用同源相对路径
  （靠 runtime 注入的 `<base href="<origin>/">` 落到站点 origin）。**别再把域名写回 meta。**
  **绳匠头像不一样，别照图标抄：** 报表包的 `meAvatar` / `projectEvent` 只认
  `https://<host>.(mihoyo|miyoushe|hoyoverse).com/`（同源地址与 `data:` 会被丢掉、退回昵称首字），
  所以头像走 `ui.meta.ui.csp.resourceDomains` 的**精确域名白名单**（`upload-bbs.miyoushe.com` 等）。
  **写成 `https://*.mihoyo.com` 会让应用直接打不开**（`policy_denied`，客户端
  `renderer.log` 的 `[TraeApp runtime failed] ... reason: load`，v9 事故实测）。
  另外头像在登录时就有了，`account` 事件却要等 `collect()` 跑完，所以编排内核在进 `collect()`
  之前先发一条只带头像的 `account`（`announceAvatar()`），采集结束再发完整的那条。
- **页面 fetch 自己的接口要显式放行站点 origin**：`ui.meta.ui.csp.connectDomains` 里写了
  `https://zzz-stats.traesite.cn`。宿主 iframe 的 `'self'` 未必等于站点 origin，
  不放行的话宿主里的页面连不上 `/zzz/*`。**换入口域名时这里要同步改。**
- **二维码轮询的抖动不能作废整次登录**。passport 对机房出口 IP 会回 `retcode -3503`
  （「当前设备或网络环境存在风险」），`-3501` 才是二维码真失效。SDK 侧已按这个分层重试
  （`packages/sdk/login-node.mjs`）；App 还额外在 `src/runs.ts` 的 `resilientFetch` 里兜了一层，
  因为 App 只认 npm 上已发布的 SDK —— **SDK 发布带重试的版本后那段包装要删掉**。
- **发布包必须删掉 `runtime/src/`**，用 `npm run prepare:release -- <OUT> --app-id <id>`
  （= `scripts/prepare-upload.mjs`：跑官方 `prepare-release` → 删 `runtime/src` → 重打 zip）。
  不删的话平台构建任务会 `BUILD_JOB_FAILED`（`BackoffLimitExceeded`，pod 反复重启）。
  **这个目录是我们的副产品**：`src/**` 被 esbuild 内联进 `runtime/server/main.mjs` 之后，
  tsc 编出的 `dist/src/**` 又被整棵复制进 `runtime/`，是没人 import 的死文件。
  定位方法记在这里，省得下次再从「页面太大/依赖装不上」猜起：换成官方脚手架的 `runtime/`
  能部署、只删 `runtime/src/` 也能部署，**页面 1.7MB 本身不是问题**（实测能部署）。
- **报表包的资产必须在构建期内联**，不能用运行时 `require.resolve`：发布包不含 `node_modules`。
  所以 `scripts/sync-assets.mjs` 把 `report-ui` 的 `styles.css` 抄成 `web/report.css.txt`、
  把 `assets/config/report.json` 抄成 `src/vendor/report-config.ts`。改过 `report-ui` 之后要重跑
  （`npm run build` 与 `prepare:release` 都会先跑一次）。
- **trae-app 的报表包是「构建期 vendor」的，不是 npm 依赖**：`package.json` 里**没有**
  `@atian25/zzz-stats-report`（Kit 的 `prepare-release` 会拒绝任何本地依赖：
  `Release dependencies must be registry-resolvable`）。`scripts/sync-assets.mjs` 先跑
  `report-ui` 的 build，再把整包**复制**到 `node_modules/@atian25/zzz-stats-report`
  （跳过 `node_modules`/`test`/`examples`），`echarts` / `echarts-for-react` 由 app 自己声明。
  改完报表包直接构建即可，不用等 npm 传播。
- **复制而不是 `file:` 软链**：esbuild 沿真实路径解析依赖，软链会让 `react` 落到
  `packages/report-ui/node_modules/react`（pnpm 那份），和 app 自己那份成为两个实例，
  页面一渲染就是 `Cannot read properties of null (reading 'useState')` —— 整页黑屏
  （V39 线上踩过）。复制后包里没有 `node_modules`，React 全局一份。
- 报表包**仍然照常发 npm**（release-please），那是给仓库外的消费方用的，不阻塞部署。
- **样式只能以文本注入 `<style>`**：构建器用 esbuild 默认配置把 `web/main.ts` 打成单文件，
  `import './x.css'` 的产物不会被 HTML 引用，实测直接丢样式。
- **图标走 CDN**（`icons-cdn` 解析器），不是包里 0.1.0 的 base64 内联：report 要经 MCP 传给页面，
  内联会让每次取报表多 1~2MB。等报表包发布带 `icons: 'cdn'` 的版本，再改回 `prepareReport`。
- 宿主限制：不要把本机业务服务当验收手段（`AGENTS.md` 顶上的开发期验收仍然适用），
  App 的验收走 MCP 与真实宿主；也不能用浏览器调试/验收 TRAE App。

## 改完必须回填文档与模板

**产物不入库，只改产物等于没改。** `output/` 整个在 `.gitignore` 里（账号目录、`report.html`、
凭据临时文件全在它下面），它只是本次构建的
临时结果；真正沉淀下来、下一个人接着用的是仓库里的这四类文件：

| 文件 | 管什么 |
|---|---|
| `SKILL.md` | **运行期**说明书：宿主 agent 拿到这份 skill 后，怎么向用户描述产物、怎么做采集 |
| `docs/report-rules.md` | **规范与理由**：口径、验收数字、踩过的坑，维护者读 |
| `AGENTS.md` | **开发期铁律**：改哪类东西要同步什么、哪些口径不许动 |
| `assets/report/template.html` + `charts.{js,css}` | **模板本身**：DOM 结构、内联脚本、样式 |

每次改完，逐项过一遍：本次改动涉及的行为，这四类里有没有对应描述？
没有就补，过时的就改。特别是 `SKILL.md` 的「产物里有哪些交互」表——
**它是宿主 agent 读的唯一入口**，写不全就等于用户永远看不到这个功能。

`template.html` 目前不含标签/高亮逻辑（那些都在 `charts.js` 里），改视觉时先确认
要不要动它，别默认「模板肯定不用改」。

**反面案例**：有一段时期 README 的预览图和文档都停在旧版——折线还是黄色、图例还带
「黄线＝累计不歪率」尾注、右轴还是 60%，而代码早就改成红绿蓝三档、图例四条的固定宽度、
右轴固定 100%。代码改了、产物看着也对了，但没有任何东西提醒「文档里的描述已经过期」，
直到有人对着 README 问「截图没更新」。**只改代码不回填文档，症状就是这样：
本地打开是对的，别人照文档理解全是错的。**

## 凭据性临时文件：用完即删

`output/` 根下有三个**凭据性临时文件**（固定名，登录成功那一刻必须清掉）：

| 文件 | 是什么 |
|---|---|
| `login-qr.png` | 二维码截图，**还能被扫**（扫了只提示失效，但图本身是登录码） |
| `sms-code.txt` | 短信验证码中转，明文 |
| `qr-refresh` | 换图信号 |

**为什么在 `output/` 根，而不是账号目录里**：账号名要等登录成功、甚至采集完才知道（昵称只能从页面读），
而二维码在**登录之前**就得落盘。挂在账号目录下就没有确定路径可写。
它们的生命周期也确实是「登录前」，跟账号数据不是一回事。

三条铁律：

1. **登录成功即删**，不等采集跑完。后面还要跑 6 个频道，没理由让作废的登录码在盘上多躺几十秒。
2. **失败路径也删**。`finally` 兜住「登录失败/采集抛错」；**Ctrl-C / kill 必须靠显式信号处理**——
   async `main()` 的 `finally` 在 SIGINT 下**根本不执行**（实测过），指望它就会留下二维码。
   信号回调里只用同步 API，不要 await。
3. **只删这三个固定文件名，永不删目录、不递归。** `output/` 里同时装着账号目录
   （`output/<账号名>/data/` 含 UID 与每金记录），删目录就是删用户数据。
   `--keep-verify` 只给排障用，默认关。

**固定文件名 + `?t=` 破缓存**：盘上是固定名（覆盖写），靠图片服务 URL 里的
`?t=<毫秒>-<序号>` 破缓存。`?t=` 要带单调序号，只有毫秒时间戳时同一毫秒内连取两次会拿到相同 URL
（实测过），那等于没破缓存。

**换图的入口有两条，必须并行生效，不许写成二选一。** 终端按键 `r` 与信号文件
`output/qr-refresh` 是**互相独立的通道**，任一命中就刷新。这里出过一个只在特定环境组合下
才显形的 bug：早先 `collect.mjs` 写成

```js
if (stdin.isTTY) { stdin.on('data', onKey) }          // 只有 TTY 听按键
if (!stdinRaw && existsSync(REFRESH_SIGNAL)) {...}    // ← 有 TTY 就永远不查信号文件
```

而 agent 代跑的典型场景正好落在缝隙里：**进程挂在终端里（有 TTY），但 agent 没法往那个 TTY 发按键**，
它只能写文件 —— 写下去没有任何人读，日志还在打「仍在等待…」，白等几十秒才被人工发现。
所以 TTY 与否**只允许影响提示文案**，不能参与判断；判断逻辑现在集中在
`scripts/qr-wait.mjs` 的 `takeRefreshRequest()`，它的签名里根本没有 `stdinRaw`（这是刻意的：
这个参数一旦回去，两条通道就会重新退化成二选一）。回归用例：
`node skills/zzz-stats/test/test-qr-wait.mjs`（75 项，含「TTY 场景下信号文件必须生效」，
并**真实执行** `waitForLogin()` 循环本体——零件测与真跑缺一不可）。

TTY 下 `setRawMode(true)` 会关掉终端行编辑，**每个**按键都会进 `data` 事件。所以 `isRefreshKey()`
只认单个 `r`/`R`（严格相等，不是「包含 r」）：方向键的 `\x1b[A`、粘贴进来的 `rr`、回车都不能触发刷新，
否则用户随便敲个键就把二维码换掉了。

**等待循环本体必须能被真实执行地测，所以它整个搬进了 `qr-wait.mjs` 的 `waitForLogin()`**，
`collect.mjs` 只做接线（stdin、驱动、日志、保存函数都靠参数注入）。这不是为了「架构好看」：
抽这段时手滑删掉了 `let wantRefresh` 的声明，**`node --check` 一声不响**（赋值未声明变量是运行时
ReferenceError，语法合法），而我当时手写的仿真 harness 又只模拟了循环的一部分——
「语法检查过了」差点被当成「改对了」。用例 #12–#16 现在直接调 `waitForLogin()` 本体。

清理逻辑在 `skills/zzz-stats/scripts/verify-cleanup.mjs`，图片服务在 `.../image-server.mjs`，
扫码等待期的刷新通道与二维码计时在 `.../qr-wait.mjs`，
**单独成文件是为了能在不启动浏览器的情况下测**。扫码采集需要人扫、CI 跑不了，
但「删干净 / 幂等 / 不误删账号目录」「白名单只服务一个文件 / `?t=` 每次不同」这些可以对着假文件验证。
改这两段逻辑时先跑用例再改：

```bash
node skills/zzz-stats/test/test-verify-cleanup.mjs   # 27 项，不需要浏览器、不联网
node skills/zzz-stats/test/test-image-server.mjs      # 25 项，只起一个 127.0.0.1 临时端口
node skills/zzz-stats/test/test-qr-wait.mjs           # 75 项，刷新通道 + 真实等待循环
node skills/zzz-stats/test/test-login-input.mjs       # 8 项，短信输入的 TTY/文件两条来源
node scripts/test-preview-privacy.mjs   # 53 项（output/ 在场时 55 项），--preview 的隐私分流（见下）
node packages/sdk/test/test-sdk-transport.mjs            # 49 项，采集层：四个并列入口 + 「降级只在 CLI」纪律 + 国际服抛错。**不需要 skill 目录**
node skills/zzz-stats/test/test-render-contract.mjs   # 25 项，渲染层：Map/对象入参产物一致 + 采集/渲染两层目录边界
node skills/zzz-stats/test/test-core-pure.mjs         # 47 项，core.js 纯度 + 转换规则 + 面板已删 + 图标资产
node skills/zzz-stats/test/test-report-browser.mjs    # 37 项，需要 chrome；产物内嵌的 report 与 Node 口径逐字段相同
node skills/zzz-stats/test/test-icon-modes.mjs        # 13 项，图标取法：默认 cdn / 显式 inline，引用处数一致且无悬空 key
```

`test-report-browser.mjs` 默认用 `file://` 打开产物，**不需要起静态服务**；
`--data fixtures/multigold --report output/绳匠B/report.html` 可以跑第二份数据。
它会断言「产物里内嵌的 report 与 Node 对同一批 fixtures 算出的对象逐字段相同
（连 `icons` 的值都相同，只归一化 `generatedAt`）」，以及产物里 0 处 `/*__` 残留、
账号信息确实来自磁盘 meta。

模板现在只有 `zzz-report-data` 一块数据：原先那份内嵌原始 13 文件的 `zzz-stats-payload`
没有任何消费者（React 页面只读 report），已删除。所以「原始 JSON 逐键保真」这条证据链
由 Node prepare 独立比对承担，不再靠产物里的副本。

**这套用例抓到过一个结构计数抓不到的真 bug**：ECharts 量到 `display:none` 的容器、
画出 0×0 空画布——`#chart svg` 计数仍是 1，图却全白。所以它同时断言容器与 svg 的**像素尺寸**。

**旧经典产物的三段脚本顺序不能动**（原始 JSON → core+引导 → charts.js），
且**不许**把中间那段改成 `type="module"` / `await import()` / `fetch`：
charts.js 会早于 `__REPORT__` 执行、静默 return，页面全白而 console 干净。详见 `report-rules.md` §6.8。
React 生产产物只有两段（`zzz-report-data` + bundle），同样不许异步化。

**`--preview` 的隐私分流也是安全相关的**：`synthetic: true` 的数据集不打码、其余强制打码。
判错一次就是把真名截进公开仓库，所以判定逻辑单独在 `preview-privacy.mjs` 里，用例
`test-preview-privacy.mjs` 对着假数据逐条断言（含 `"true"` 字符串、`1`、缺失等坏写法
一律往安全那边倒）。**改这段先跑用例**。

用例文件在 `skills/zzz-stats/scripts/`，**新增清理范围或改了白名单就照它们的形状补一条**，不要只靠肉眼。

## 不许改的口径（改之前先问用户）

这几条是用户明确定死、并且**已经被改错/改回去过**的，改动前必须确认：

- **右栏「UP 池汇总」收角色 + 音擎，不收邦布。** 音擎是用户明确要求补进来的
  （原话「代理人汇总那个 Tab 把专武的数据也补进来吧，一样，非 UP 的放在后面」），
  并选定「独立行、同一列表」+「范围含常驻抽到的音擎」。音擎的重复次数**叫精炼不叫影画**
  （数据层复用 `portraits` 字段，渲染层按 `itemType` 换词）。
  `core.js` 的 `SUMMARY_ITEM_TYPES` 与 `build.mjs` 的 `SUMMARY_TYPES` 必须一致，
  **别把断言改回「非角色一律 fatal」**——那会把音擎误报成非法条目。
- **右栏排序：先按 UP 与否、再按最后获得时间，角色与音擎混排。**
  别再加「同组内角色在音擎前」那条——它会把 UP 音擎整体压到所有 UP 角色下面，
  时间维度的信息全丢（用户原话「专武都排在最后面了」，改错过一次）。
  标题右边有「代理人 / 专武」两个类型 chip，**与左栏的版本筛选是两套独立状态**，别合并。

- **不歪率折线始终是全局累计**，版本过滤只缩柱子、**不重算折线**。
- **两个坐标轴都固定**：右轴 0~100%（`numbers.axisWinRateMax`），左轴按频道取保底×2（`numbers.axisPullsMax`）。
  不要退回按数据自适应的写法。构建时已加自动断言（见 `report-rules.md` §9.3）：
  坐标轴退化会让**构建失败（退出码 1）且不写出产物**，不是只打告警——看到 `✖ 没有真正读取 CFG.numbers.axis*` 就是有人把读取删掉了。
- **横坐标版本号画在「线里面」**（轴与横线之间），多柱版本横线 + 两端竖虚线并真正居中，单柱版本不画任何线。
- 图例固定 4 条，行尾尾注已删（`copy.legendTail` 不再存在，不要加回来）。
- 折线三档颜色是红/绿/蓝（与柱体同语义的提亮版），不是灰。
- **折线必须带深色描边**（`colors.winRateHalo`）：同段画两遍、先粗后细，彩色线 1.4px、描边 4.6px。
  描边宽度**不能收窄到 3px**——每侧只剩 0.8px 属亚像素，抗锯齿会把它和柱色混掉，实测等于没加。
  提亮版压同色柱只有 1.31~2.30:1，没有描边这层就低于 3:1。

## 测试强度：开发过程中别面面俱到

**用户原话：「你的测试感觉老是又臭又长，是不是过度测试了？我们这个过程中的不用测试的太面面俱到，
最后我们做完后要发布的时候，再整体测试。」**

所以分两档，别把发布级的用量耗在改文案上：

- **开发过程中**：只测**这次改动本身**会不会错，而且一条断言能说清的就别写五条。
  - 改文案 / 间距 / 颜色 → **不写测试**，看一眼截图就够。文案不是契约，
    写死断言的后果是本轮那几条测试被反复改（已经发生过多次：`/7 秒/`、`/信号不稳定/`、
    `/换一张二维码/` 各挂过一次）。
  - 改数据口径、样式契约、安全边界（translit / 路径穿越 / 凭据回显）→ 必须测，这几类出错代价大。
  - 交互流程 → 挑**主路径**跑一遍；边界态（重复点击、迟到回调、竞态）留给发布前。
- **发布前**：跑 `node scripts/test.mjs --all` 全量 + 真实浏览器验收，这时候再补边界。

判断标准一句话：**这条断言挂了，是在告诉我「功能坏了」，还是只是在告诉我「文案改了」？**
后者就不该写成断言，写成断言就得跟着文案改，等于给自己上枷锁。

临时验证脚本（`*.tmp.mjs`）用完即删，不要留在仓库里。

## 提交

- commit message 不带 `Co-authored-by`、`Generated with`、`🤖` 之类标记。

- **看到不是自己写的改动或提交，先当成自己的。** 这个仓库常有同一任务的多条后台分支并行写同一批文件
  （`charts.css` 被几条分支轮流改、断点被改成 760/799 又改回 720，都真实发生过）。
  先看 `git log --format="%H %ci %s"` 的提交时间和内容，对不对得上自己刚派下去的任务；对上就直接接着收尾。
  别停下来反复盘问「是不是另一个 Bot 在写」——实测过几次，查到最后都是自己的后台任务链；
  真拿不准先看时间戳和内容，别把「并发」当结论往上报。
  收尾以实测验证过的那个版本为准，重复的分支停掉再提交。
