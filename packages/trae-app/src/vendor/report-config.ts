/**
 * 自动生成，别手改：`node scripts/sync-assets.mjs`。
 * 来源：`@atian25/zzz-stats-report` 的 `assets/config/report.json`。
 * 内联理由见脚本注释：发布包不含 node_modules，运行时解析这个子路径必然失败。
 */
export const reportConfig: Record<string, unknown> = {
  "schema": "zzz-stats/report-config@1",
  "version": "2026-11",
  "_comment": "报表口径与文案的唯一来源。改称号、改阈值、改配色都只改这里，不要改 scripts/ 或 assets/report/。",
  "numbers": {
    "_comment": "sPityExpect × fiftyFifty = 角色池每 UP 期望抽数（62.5 × 1.5 = 93.75）；这里的「每 UP 期望」只作理论基准，右栏标记的判据见下一条 _luckComment（按总抽倍率分 6 档，不再是每 UP 均抽）。detailBarMinPx：详情条的最小宽度（px）——文字再短也至少这么宽，保证「1 抽」这类短条也放得下标签。**详情条的分母不在配置里**：改前是 detailBarDivisor 写死 100（超过 100 抽全部封顶满宽），现已删除；现在由 build-report 按「该频道当前视图的最大抽数 vs 该频道 pityCap」现算，落在 details[].divisor，详见仓库 docs/report-rules.md §6.4。 countsTowardTotals：邦布抽卡用的是邦布币，和调频券不是同一种货币，所以不计入「总抽卡数 / 平均每金」这些跨频道汇总。channels[].pityCap：该频段官方保底抽数（常驻/独家/重映 90，音擎/回响 80，邦布 80，见 packages/sdk/docs/api.md §5）。luckTiers / luckExpectPerUp：右栏每行欧非标记的判据，见下一条 _luckComment。",
    "sPityExpect": 62.5,
    "fiftyFifty": 1.5,
    "_luckComment": "右栏欧非标记的判定口径，用户选定，不要改。**改前是「每 UP 均抽 vs 93.75 ±15%」二分（欧/非），已作废——不要和这套并存。** 现在是按**总抽倍率**分 6 档：期望抽数 = 该角色出现次数 upRounds × luckExpectPerUp(93.75)，倍率 ratio = pulls ÷ 期望抽数，再按 luckTiers 里各区间的 max/min 落档（区间为左闭右开，最后一档 bad3 只有 min）。为什么换：19 只里有 14 只只抽过 1 只，用「均抽」等于把单次运气当成角色属性；按总抽算，多只角色有对应的 N × 93.75 基准——蕾米埃尔抽 3 只花 194 抽、期望 281.25、倍率 0.690 是欧（旧口径「均 64.7」结论相同，但 194 这个绝对数看着吓人容易误读），而单抽一只的角色期望就是 93.75，判的是「这么快就出了」还是「抽了多久」。中间档（0.85 ~ 1.15）不标、不占位。只对 isUp === true 的角色判，非 UP 角色没有抽数据，不标也不占位。",
    "luckExpectPerUp": 93.75,
    "_luckTiersComment": "6 档按倍率升序排列，**顺序必须是单调阶梯**：euro3 最欧 → euro2 → euro1 →（不标）→ bad1 → bad2 → bad3。写法约定：欧档只给 max（不含），非档给 min（不含）+ max（含），最后一档只有 min。count = 连排几颗 emoji；label 进 aria-label（读屏读得出「极欧」等），不能只有图没有语义。**不要给 emoji 加原生 title**——整行已有 data-tip，两个会叠。平档没有条目，渲染层用 null 表示「不标」。",
    "luckTiers": {
      "euro3": {
        "max": 0.35,
        "emoji": "🌟",
        "count": 3,
        "label": "极欧"
      },
      "euro2": {
        "max": 0.6,
        "emoji": "🌟",
        "count": 2,
        "label": "很欧"
      },
      "euro1": {
        "max": 0.85,
        "emoji": "🌟",
        "count": 1,
        "label": "偏欧"
      },
      "bad1": {
        "min": 1.15,
        "max": 1.45,
        "emoji": "💀",
        "count": 1,
        "label": "偏非"
      },
      "bad2": {
        "min": 1.45,
        "max": 1.8,
        "emoji": "💀",
        "count": 2,
        "label": "很非"
      },
      "bad3": {
        "min": 1.8,
        "emoji": "💀",
        "count": 3,
        "label": "极非"
      }
    },
    "baselineWinRate": 50,
    "extremePulls": 40,
    "multiGoldSortGap": 9,
    "detailBarMinPx": 44,
    "_portraitsCapComment": "影画上限（游戏内 6）。右栏的影画数是「记录中出现次数 − 1」，超过这个数只可能是 6 影后继续重复获取，所以只是标一下、不截断——照实显示才是诚实的。",
    "portraitsCap": 6,
    "segmentLabelMin": 8,
    "barMaxWidth": 56,
    "winRateTiers": [
      {
        "max": 35,
        "key": "unlucky"
      },
      {
        "max": 50,
        "key": "shrodinger"
      },
      {
        "max": null,
        "key": "lucky"
      }
    ],
    "axisPullsMax": {
      "character_up": 180,
      "weapon_up": 160,
      "permanent": 180,
      "bangboo": 160,
      "character_return": 180,
      "weapon_return": 160
    },
    "axisWinRateMax": 100,
    "winRateShape": {
      "_comment": "累计不歪率的「轨迹形状」参数，供「非酋翻身记」「薛定谔的非酋」两个标签使用。nonEdge/euroEdge：判定非酋与欧的分界，中间那条带两边都不算（它就是「薛定谔」带，在里面游荡不算横跳）。50 是 50/50 理论期望，小欧/大欧都在它之上，所以 50 不是横跳线。minSamples：前 N 轮的累计值是噪音，1 轮 0% 不是「曾经非酋」，默认从第 5 轮起算。window：横跳要在滑动窗口上看——全程累计会把早年的坑越摊越淡（多金账号累计谷底 42.9% 从没进过非酋档，但 10 轮窗口一路从 70% 掉到 20% 再回 80%）。oscillationFlips：窗口序列里非↔欧切换几次算「来回横跳」，2 次＝完整一个来回（非→欧→非 或 欧→非→欧）。",
      "nonEdge": 35,
      "euroEdge": 50,
      "minSamples": 5,
      "window": 10,
      "oscillationFlips": 2
    }
  },
  "channels": [
    {
      "id": 2,
      "key": "character_up",
      "enum": "GACHA_TYPE_CHARACTER_UP",
      "label": "独家频段",
      "detailLabel": "独家",
      "kind": "avatar",
      "has5050": true,
      "countsTowardTotals": true,
      "pityCap": 90
    },
    {
      "id": 3,
      "key": "weapon_up",
      "enum": "GACHA_TYPE_WEAPON_UP",
      "label": "音擎频段",
      "detailLabel": "音擎",
      "kind": "weapon",
      "has5050": true,
      "countsTowardTotals": true,
      "pityCap": 80
    },
    {
      "id": 1,
      "key": "permanent",
      "enum": "GACHA_TYPE_PERMANENT",
      "label": "常驻频段",
      "detailLabel": "常驻",
      "kind": "permanent",
      "has5050": false,
      "countsTowardTotals": true,
      "pityCap": 90
    },
    {
      "id": 5,
      "key": "bangboo",
      "enum": "GACHA_TYPE_BANGBOO",
      "label": "邦布频段",
      "detailLabel": "邦布",
      "kind": "bangboo",
      "has5050": false,
      "countsTowardTotals": false,
      "pityCap": 80
    },
    {
      "id": 102,
      "key": "character_return",
      "enum": "GACHA_TYPE_CHARACTER_RETURN",
      "label": "独家重映",
      "detailLabel": "独家重映",
      "kind": "avatar",
      "has5050": true,
      "countsTowardTotals": true,
      "pityCap": 90
    },
    {
      "id": 103,
      "key": "weapon_return",
      "enum": "GACHA_TYPE_WEAPON_RETURN",
      "label": "音擎回响",
      "detailLabel": "音擎回响",
      "kind": "weapon",
      "has5050": true,
      "countsTowardTotals": true,
      "pityCap": 80
    }
  ],
  "titles": {
    "_comment": "按「角色池每 UP 均（含歪）」10 档，边界与名称来自 2026-11 的工坊样本拟合。改档位只改这个数组，按 maxPullsPerUp 升序排列。**顺序必须是单调阶梯：抽数越少越欧、越多越非，中间不许回头。** 踩过一次：`欧非守恒`(neutral) 原本排在 95 档，比 99 档的 `欧气附体小欧皇`(lucky) 靠前，于是 89 抽叫大欧皇、95 抽叫守恒、99 抽又叫小欧皇——抽得越多反而越「欧」，语义反了，用户直接问「小欧皇咋比欧非守恒还差」。现在 `欧非守恒` 排在 99 档，作为**最后一个欧档**(95 `欧气附体小欧皇`) 与**第一个非档**(105 `欧气不足小非酋`) 之间的分水岭。tone 的语义：lucky 欧 / neutral 守恒 / unlucky 非，颜色由 charts.css 的 `.title-name[data-tone]` 渲染，三档必须肉眼可辨。",
    "metric": "pullsPerUp",
    "tiers": [
      {
        "maxPullsPerUp": 62.5,
        "name": "终极无敌至尊欧皇",
        "tone": "lucky"
      },
      {
        "maxPullsPerUp": 80,
        "name": "万里挑一至尊欧皇",
        "tone": "lucky"
      },
      {
        "maxPullsPerUp": 90,
        "name": "欧气满满大欧皇",
        "tone": "lucky"
      },
      {
        "maxPullsPerUp": 95,
        "name": "欧气附体小欧皇",
        "tone": "lucky"
      },
      {
        "maxPullsPerUp": 99,
        "name": "欧非守恒",
        "tone": "neutral"
      },
      {
        "maxPullsPerUp": 105,
        "name": "欧气不足小非酋",
        "tone": "unlucky"
      },
      {
        "maxPullsPerUp": 110,
        "name": "薛定谔的非欧",
        "tone": "unlucky"
      },
      {
        "maxPullsPerUp": 117,
        "name": "超级至尊非酋",
        "tone": "unlucky"
      },
      {
        "maxPullsPerUp": 125,
        "name": "千里挑一大非酋",
        "tone": "unlucky"
      },
      {
        "maxPullsPerUp": null,
        "name": "终极无敌至尊非酋",
        "tone": "unlucky"
      }
    ]
  },
  "tags": {
    "_comment": "kind=metric 看整体指标；kind=series 看连续段；kind=event 看事件计数；kind=round 看单轮性质。conditions 全部满足才出现。",
    "tone": {
      "positive": {
        "color": "#F5C04A"
      },
      "negative": {
        "color": "#FF5F6D"
      },
      "neutral": {
        "_comment": "中性色。早先借用多金青点的青色 #7BE0FF，青点删除后改回真正的中性灰 —— 青色在别处已无语义，留着一个无来源的青会让人以为它还对应什么。取值刻意避开 shrodinger 的 #8A8A96（那是「薛定谔」专用的灰），两者语义不同不能同色。",
        "color": "#B8B8C4"
      },
      "info": {
        "color": "#3F7BFF"
      },
      "shrodinger": {
        "color": "#8A8A96"
      },
      "highlight": {
        "color": "#FFE066"
      }
    },
    "rules": [
      {
        "id": "lucky-aura",
        "name": "欧气附体",
        "tone": "positive",
        "kind": "metric",
        "any": [
          {
            "metric": "multiGoldRounds",
            "op": ">=",
            "value": 1
          },
          {
            "metric": "extremeRounds",
            "op": ">=",
            "value": 2
          }
        ],
        "tip": "十连出过 {multiGoldRounds} 次多金（双金 {multiGold2} · 3 金 {multiGold3}）· {extremeRounds} 次在 {extremePulls} 抽内出金"
      },
      {
        "id": "great-luck",
        "name": "运势极佳",
        "tone": "positive",
        "kind": "metric",
        "all": [
          {
            "metric": "maxUpStreak",
            "op": ">=",
            "value": 4
          }
        ],
        "tip": "最长 {maxUpStreak} 连 UP",
        "suppressWhen": [
          "up-streak"
        ]
      },
      {
        "id": "bad-streak",
        "name": "时运不济",
        "tone": "negative",
        "kind": "metric",
        "all": [
          {
            "metric": "maxLossStreak",
            "op": ">=",
            "value": 3
          }
        ],
        "tip": "最长 {maxLossStreak} 连歪",
        "suppressWhen": [
          "loss-streak"
        ]
      },
      {
        "id": "unlucky-aura",
        "name": "非酋附体",
        "tone": "negative",
        "kind": "metric",
        "all": [
          {
            "metric": "pullsPerUp",
            "op": ">",
            "value": 110
          }
        ],
        "tip": "每 UP 均 {pullsPerUp} 抽"
      },
      {
        "id": "up-streak",
        "nameTemplate": "代理人 {k} 连 UP",
        "tone": "positive",
        "kind": "series",
        "series": "upStreak",
        "_comment": "breakOnGuaranteed：上一轮十连带出了非 UP 副金，说明下一发是大保底，不算 50/50 连胜，必须打断连 UP。关掉会把 4 连算成 5 连。 minK：单发成的「1 连」不算标签；每个不同长度各出一个标签，不是只留最长。",
        "breakOnGuaranteed": true,
        "tipTemplate": "{versions}：{chain}",
        "minK": 3
      },
      {
        "id": "loss-streak",
        "nameTemplate": "代理人 {k} 连歪",
        "tone": "negative",
        "kind": "series",
        "series": "lossStreak",
        "tipTemplate": "{versions}：{chain}",
        "minK": 3,
        "_comment": "minK：单发成的「1 连」不算标签；每个不同长度各出一个标签，不是只留最长。"
      },
      {
        "id": "multi-gold",
        "nameTemplate": "十连双金",
        "nameTemplate3": "十连 3 金",
        "nameTemplate4": "十连 4 金",
        "tone": "positive",
        "kind": "event",
        "event": "multiGold",
        "showCount": true,
        "tipTemplate": "{list}",
        "_comment": "按一组的金数分档出标签：2 金→十连双金，3 金→十连 3 金，4 金→十连 4 金。2 金保留中文「双金」（约定俗成），3 金及以上写阿拉伯数字。不要只写 nameTemplate —— 三金被叫成双金是事实错误（实测账号里 雅 79/1/5 就是三金）。 tone 用 positive（金）：十连出多金是明确的欧，不该用中性灰。"
      },
      {
        "id": "near-miss",
        "nameTemplate": "似非实欧",
        "tone": "info",
        "kind": "round",
        "match": {
          "offAbove": 0,
          "totalBelowMean": true
        },
        "showCount": true,
        "tipTemplate": "{list}"
      },
      {
        "id": "non-to-euro",
        "name": "非酋翻身记",
        "tone": "positive",
        "kind": "metric",
        "highlight": "line",
        "_comment": "翻身：曾经真的掉进过非酋档，现在爬出来了，而且涨幅够大。三个条件缺一不可——只写「曾是非酋」会让所有新号都中（前几轮样本少，很容易 0%）；只写「现在涨了」会把本来就在欧档的正常回归也算进来。不与「薛定谔的非酋」互斥（用户明确要求）：一个号可以既翻过身、又一路来回跳。**tip 不写涨幅，写「最低 / 最高 / 当下」三点**：涨幅是派生量，读者真正想知道的是曲线的三个关键时刻；只写最低和当下，看不出中间冲得多高（用户原话「不用写涨百分比，加下最高不歪率的描述，即最低、最高、当下」）。三点都带版本号，读者能自己回图上核对。判据里的 winRateRise 仍然保留，它只是不再进文案。",
        "all": [
          {
            "metric": "winRateTrough",
            "op": "<",
            "value": 35
          },
          {
            "metric": "winRate",
            "op": ">=",
            "value": 35
          },
          {
            "metric": "winRateRise",
            "op": ">=",
            "value": 15
          }
        ],
        "tip": "累计不歪率\n最低 {winRateTrough}%（v{winRateTroughVersion}）\n最高 {winRatePeak}%（v{winRatePeakVersion}）\n当下 {winRate}%（v{winRateFinalVersion}）"
      },
      {
        "id": "shrodinger-non",
        "name": "薛定谔的非酋",
        "tone": "shrodinger",
        "kind": "metric",
        "highlight": "line",
        "_comment": "横跳：不是「样本少没定型」，而是不歪率在非酋和欧之间来回跳。判据在滑动窗口序列上数非↔欧切换，不是看累计曲线——累计会把早年的坑摊平（多金账号累计谷底 42.9% 从没进过非酋档，但近 10 轮不歪率从 70% 掉到 20% 再回 80%）。**flips 数的是完整窗口的全序列，不是最近几轮**，所以这是**历史事件、不是当前状态**：一个号可能很多轮前就稳定了，标签仍然成立。因此 tip 必须带出版本区间和距今轮数，**不得写成「近期」**。判定仍要求窗口真的进出非酋档（<35%），不是在小欧/大欧之间浮动（那两档都在 50% 以上，同属欧，不算横跳）。第二行逐条列出每次横跳的「版本 · 轮次 · 方向 · 近 N 轮不歪率」，掉进非酋档的那段还带最低点——只写「来回 2 次」看不出是从 55% 掉到 30% 还是 49%↔51%，那是两件完全不同的事。**文案里不出现「窗口」二字**：那是算法内部说法，读者不知道在量什么；必须写全「近 N 轮不歪率」，并和顶部「累计不歪率」明确区分——两者是不同的量（多金账号累计谷底 42.9%，但近 10 轮能掉到 20%）。",
        "all": [
          {
            "metric": "winRateFlips",
            "op": ">=",
            "value": 2
          }
        ],
        "tip": "不歪率曾在非酋和欧之间来回横跳 {winRateFlips} 次（v{winRateFlipFromVersion}～v{winRateFlipToVersion}），最近一次在 {winRateFlipToAgo} 轮前\n{winRateFlipList}"
      }
    ],
    "_prioComment": "优先级从高到低。冲突时保留优先级靠前者：「运势极佳/时运不济」是宏观概括，一旦有具体的 K 连 UP / K 连歪标签，前者就多余了（同一件事说两遍），所以被 suppress。「欧气附体」与「非酋附体」互斥：前者看双金/极欧，后者看均值过高，同时成立时以非酋为准（负向信息更有行动价值）。"
  },
  "colors": {
    "_comment": "堆叠柱下段＝歪掉的抽数，上段＝UP 本身。柱体表达运气，红章表达 50/50 结果，两者不是一回事。",
    "_winRateComment": "折线三档和柱体用同一套语义色（红→绿→蓝＝差→好→极好），但**不能直接复用柱体的色值**：折线会横穿柱子，同色时对比度只有 1.00:1，压在柱子上就看不见了。所以折线取同色相的**提亮版**，对底色 7.7~10.9:1。提亮版压在同类柱子上仍不够（实测红 1.31 / 绿 2.30 / 蓝 1.80，全低于 3:1），所以每段线再画一层深色描边（`winRateHalo`，见下一键），实测紧邻对比度升到红 5.67 / 绿 9.13 / 蓝 6.69。改这三个值只改这里。",
    "extreme": {
      "top": "#3F7BFF",
      "off": "#1B3C78"
    },
    "good": {
      "top": "#2E8F45",
      "off": "#1B5E2A"
    },
    "bad": {
      "top": "#FF5F6D",
      "off": "#A81E28"
    },
    "versionDivider": "#3A3A42",
    "lossStamp": "#FF5F6D",
    "detailGood": "#2E8F45",
    "detailBad": "#FF5F6D",
    "accent": "#F5C04A",
    "qrPlate": "#FFFFFF",
    "winRateUnlucky": "#FF8A94",
    "winRateSchrodinger": "#5FD98A",
    "winRateLucky": "#7FB4FF",
    "_winRateHaloComment": "折线的深色描边。折线会横穿柱子，提亮版同色相压在柱体上只有 1.31~2.30:1（实测红 1.31 / 绿 2.30 / 蓝 1.80），描边把线和柱子隔开。**取深色而不是换更亮的线色**：换亮只解决绿档，红蓝仍低；深色描边三档一次解决，且能保住「红/绿/蓝＝差/好/极好」的语义。取值比图表底色 #1d1d23 更深，对**柱体浅色上段** 4.74~6.57:1、对底色 1.16:1（几乎无感），所以线画在空白处不会多出一圈黑边，只在压到柱子时起作用。**已知局限**：压在柱体**深色下段**时只有 1.82~2.66:1（蓝深最差），此时描边和柱子几乎混在一起——但这一档本来就不需要描边补救（彩色线压深色段本身已有 3.23~6.00:1，全部达标），所以不构成问题。",
    "winRateHalo": "#0d0d10",
    "_barDimComment": "标签悬浮时压暗**未命中**区域的蒙层色。反差式高亮：不点亮命中项，而是把无关区域压暗，让命中的柱靠亮度差跳出来——因为命中的柱可能只有 1~4px 高，圈出来也看不清。取值是图表的深色底（与 --bg #16161a 同族），不是纯黑：纯黑会把柱子压成死黑一片，像图坏了。透明度见 charts.js 的 DIM_ALPHA（**0.7**；0.55 时命中/未命中实测只有 1.90:1，用户反馈反差不够；0.7 提到 3.63:1；0.75 以上未命中的柱会压到接近底色，读者会以为那些轮次没有记录）。**A 类标签（非酋翻身记 / 薛定谔的非酋）用同一层蒙层整片盖住绘图区**（不绕开任何柱位），因为它们讲的是整条曲线、没有命中柱的概念。",
    "barDim": "#16161a",
    "_barLiftComment": "标签悬浮时**提亮命中区背景**的浅色。B 类是双向的：补集压暗（barDim）、命中区提亮（barLift），把命中那块做成一个亮区。必须铺在**柱子之下**（z 低于柱子），只提亮背景、不染柱体颜色——早先的淡色带方案铺在柱子之上，把柱子和折线一起染白了。A 类不用它（A 类整片压暗、没有命中区）。",
    "barLift": "#f0f0f1"
  },
  "copy": {
    "chartTitle": "抽卡总览",
    "detailTitle": "抽卡详情",
    "titleRowMeta": "{upCount} 个 UP · {pulls} 抽",
    "chartMetaFiltered": "{shown} / {upCount} 个 UP · {pulls} 抽",
    "chartEmpty": "还没有可画的 UP 记录",
    "detailEmpty": "这个频段还没有 S 级记录",
    "detailFilterEmpty": "当前版本筛选下没有记录",
    "detailCharsTitle": "UP 池汇总",
    "detailCharsEmpty": "这个账号还没有 UP 池记录",
    "charsFilterAvatar": "代理人",
    "charsFilterWeapon": "专武",
    "detailCharPulls": "{n} 抽",
    "detailCharLost": "歪 {n} 次",
    "mergeToggle": "真实抽数",
    "legend": [
      {
        "text": "红＝超出均值",
        "swatch": "bad"
      },
      {
        "text": "深色段＝歪掉的抽数",
        "swatch": "badOff"
      },
      {
        "text": "蓝＝极欧 ≤ {extremePulls} 抽",
        "swatch": "extreme"
      },
      {
        "text": "绿＝欧",
        "swatch": "good"
      }
    ],
    "tip": {
      "multiGoldRound": "本发十连多金",
      "nearMiss": "似非实欧，白赚大保底",
      "direct": "总共 {total} 抽，直出",
      "guaranteed": "总共 {total} 抽，大保底，上个池子歪了「{from}」",
      "lost": "总共 {total} 抽，大保底，{off} 抽歪{names}",
      "winRate": "累计不歪率 {rate}%"
    },
    "repo": {
      "url": "https://github.com/atian25/zzz-stats",
      "label": "npx skills add atian25/zzz-stats",
      "_comment": "报表右上角显示安装命令，点击打开仓库。为什么显示命令而不是 URL：看到报表的人最可能想做的是装上它，一条能直接粘的命令比一个还要再找 README 的地址更有用。改仓库只改这里，图标会自动保留。"
    }
  },
  "privacy": {
    "_comment": "三态循环：0 全显示 → 1 仅打码 UID → 2 全打码。对外截图请先点到 2。",
    "maskName": {
      "keepFirst": true,
      "mask": "*"
    },
    "maskUid": {
      "keepHead": 3,
      "keepTail": 2,
      "mask": "*"
    }
  }
};
