/**
 * Pure data/config validation; never reads assets or inspects renderer source.
 *
 * validateReport({ report, internals, cfg = report.config }) returns
 * { warnings, fatal }, without logging, mutation, throwing policy, or I/O.
 * Pass report and internals from the SAME computeReport invocation.
 * warnings permit intentional missing-detail/icon degradation; fatal indicates
 * contradictory data, broken closure/numbering, or invalid configuration axes.
 * Consumers must not deliver an output with a nonempty fatal array.
 */
const SUMMARY_TYPES = new Set(['ItemType_Avatar', 'ItemType_Weapon']);

export function validateReport({ report, internals, cfg = report?.config } = {}) {
  if (!report || !internals || !cfg) {
    throw new TypeError('validateReport requires report, internals and report config');
  }
  const CFG = cfg;
  const { channelReports, details } = internals;
  const fatal = [];
  const warnings = report.dataIntegrity.complete ? []
    : [report.dataIntegrity.message, ...report.dataIntegrity.issues];
  for (const c of channelReports) {
    if (!c.stats) {
      warnings.push(`${c.label}: index 里没有对应 type_stats，抽数只能从记录推算`);
      continue;
    }
    const recordedPulls = c.golds.reduce((s, g) => s + g.count, 0);
    const pity = c.stats.pity ?? 0;
    if (recordedPulls + pity !== c.stats.pulls) {
      warnings.push(`${c.label}: 金抽数 ${recordedPulls} + 垫抽 ${pity} = ${recordedPulls + pity} ≠ 官方 ${c.stats.pulls}`);
    }
    if (c.golds.length !== c.stats.sCount) {
      warnings.push(`${c.label}: 金数 ${c.golds.length} ≠ 官方 s_count ${c.stats.sCount}`);
    }
    /*
     * 扣垫抽口径的自检：我们算的「每金」应当等于官方 avr_up_count。
     * 官方这个字段本身就是 (total_count - next_s_cur_times) / s_count，
     * 对不上说明垫抽读错了、或 total_count 不是同一个口径——这比金数对得上更有价值。
     */
    if (c.stats.upAvg != null && c.stats.upAvg > 0) {
      /*
       * 官方 avr_up_count 的分母是 up_count，没有 UP 的频道（常驻 / 邦布 / 空池）退回 s_count。
       * 实测 6/6 频道都严格等于 (total_count − next_s_cur_times) / 分母：
       *   独家 87.9 · 音擎 73.8 · 常驻 65.8 · 邦布 48.6 · 独家重映 76 · 音擎回响 0。
       * 对不上说明垫抽读错或 total_count 口径变了——这比「金数对得上」更能抓到问题。
       */
      const denom = (c.stats.upCount || 0) > 0 ? c.stats.upCount : c.stats.sCount;
      const ours = denom ? (c.stats.pulls - (c.stats.pity ?? 0)) / denom : null;
      if (ours != null && Math.abs(ours - c.stats.upAvg) > 0.1) {
        warnings.push(`${c.label}: 每 ${denom === c.stats.upCount ? 'UP' : '金'} ${ours.toFixed(1)} ≠ 官方 avr_up_count ${c.stats.upAvg}（垫抽口径可能不一致）`);
      }
    }
    if (c.has5050) {
      const sumRounds = c.rounds.reduce((s, r) => s + r.total, 0);
      if (Math.abs(sumRounds - (c.stats.pulls - pity)) > 0) {
        warnings.push(`${c.label}: UP 轮总抽 ${sumRounds} ≠ 官方已抽 ${c.stats.pulls - pity}`);
      }
    }
  }
  const nonBangbooPulls = channelReports.reduce((s, c) => s + (c.key === 'bangboo' ? 0 : c.stats?.pulls ?? 0), 0);
  if (report.totals.pullsOfficial != null && report.totals.pullsOfficial !== nonBangbooPulls) {
    warnings.push(`官方 total_gacha_count=${report.totals.pullsOfficial} ≠ 非邦布频道之和 ${nonBangbooPulls}（两个口径都不含邦布）`);
  }

  /*
   * 轴上限的防回归校验。
   *
   * 为什么要有这条：右轴（不歪率）曾经「修好又退回去」一次——
   * 左轴改成了「先读配置 axisPullsMax」，右轴漏了同一步、只留了自适应，
   * 于是角色池显 60%、音擎显 80%，跨图没法对比。
   * 之所以没被发现，是因为独家重映那栏峰值恰好 100%、自适应出来也是 100%，
   * 随便点开一个频道看着是对的。
   *
   * 这里做的不是「验证图表」，而是**验证产物里每个频道都拿到了配置的固定上限**：
   * 产物 HTML 里会内嵌 report 数据，前端照这个值设轴。只要有一个频道缺键，
   * 前端就会静默回退到自适应——所以必须在这里断言「每个可画频道都有值」。
   */
  const axisWinMax = CFG.numbers.axisWinRateMax;
  const pullsMaxCfg = CFG.numbers.axisPullsMax ?? {};
  if (axisWinMax == null) {
    fatal.push('config.numbers.axisWinRateMax 没配：右轴会回退成按数据自适应，跨图将无法对比');
  } else {
    for (const c of report.charts) {
      if (!c.winRate?.length) continue;
      const peak = Math.max(...c.winRate);
      if (peak > axisWinMax) {
        fatal.push(`${c.label}: 不歪率峰值 ${peak}% > 固定上限 ${axisWinMax}%，曲线会被截断`);
      }
    }
  }
  if (!Object.keys(pullsMaxCfg).length) {
    fatal.push('config.numbers.axisPullsMax 没配：左轴会回退成按数据自适应，跨图将无法对比');
  } else {
    for (const c of report.charts) {
      if (!pullsMaxCfg[c.key]) {
        fatal.push(`${c.label}: axisPullsMax 里没有 ${c.key}，左轴会回退成自适应，与其他频道不可比`);
      } else {
        const tallest = c.rounds.reduce((m, r) => Math.max(m, r.total), 0);
        if (tallest > pullsMaxCfg[c.key]) {
          fatal.push(`${c.label}: 最高柱 ${tallest} 抽 > 固定上限 ${pullsMaxCfg[c.key]}，柱子会被截断`);
        }
      }
    }
  }

  /*
   * 右栏口径的防回归断言。
   *
   * 右栏的影画**必须**跨全部频段算：独家能歪出常驻角色，按频道分开算会少算。
   * 这条被写错一次（右栏一度跟着 tab 走），症状很隐蔽——每个 tab 单独看着都对，
   * 只有把同一个角色在两个频道的记录加起来才能发现珂蕾妲少 1 影。
   *
   * 所以断言两件事：
   *   1) 右栏里没有「一半在 50/50 频道、一半在常驻」的角色按频道分算的痕迹：
   *      凡是在常驻出现过的角色，它的 appearances 必须 > 它在任何单个频道的出现次数。
   *      （等价于「合并过了」，比直接检查代码更靠近结果。）
   *   2) 右栏只有角色：音擎 / 邦布一条都不许进。
   */
  {
    const perChannelAppear = new Map();
    for (const channel of channelReports) {
      for (const g of channel.golds) {
        // 角色与音擎都算（右栏两种都有），邦布不算——它不进右栏
        if (!SUMMARY_TYPES.has(g.itemType)) continue;
        const k = `${g.itemId}@${channel.id}`;
        perChannelAppear.set(k, (perChannelAppear.get(k) ?? 0) + 1);
      }
    }
    for (const c of report.charSummary ?? []) {
      const perChannel = channelReports
        .map((ch) => perChannelAppear.get(`${c.itemId}@${ch.id}`) ?? 0);
      const maxOne = Math.max(0, ...perChannel);
      if (perChannel.filter((n) => n > 0).length > 1 && c.appearances <= maxOne) {
        fatal.push(`右栏 ${c.name} 出现 ${c.appearances} 次，但单频道最多就有 ${maxOne} 次：影画疑似按频道分开算了（必须跨全部频段合并）`);
      }
    }
    /*
     * 右栏只许有**角色**与**音擎**两种，邦布一律不许进。
     *
     * 用户后来要求「代理人汇总把专武的数据也补进来」并选定「独立行、同一列表」，
     * 所以音擎现在是合法条目。但**邦布仍然不合法**：整列都是邦布、没有 UP/非 UP 之分，
     * 也没有「重复获得」的意义，进右栏只会污染这一列。
     *
     * 这条断言原来写的是「非角色一律 fatal」，现在是「非角色且非音擎」。
     * 别把它改回「只许角色」——那会和 core.js 的 `SUMMARY_ITEM_TYPES` 直接打架。
     */
    const illegal = (report.charSummary ?? []).filter((c) => {
      const g = channelReports.flatMap((ch) => ch.golds).find((x) => x.itemId === c.itemId);
      return g && !SUMMARY_TYPES.has(g.itemType);
    });
    for (const c of illegal) {
      fatal.push(`右栏含邦布条目 ${c.name}(${c.itemId})：邦布没有 UP/非 UP 之分，不该进右栏`);
    }
    /*
     * 反过来也要挡：右栏条目的 `itemType` 必须与原始金记录一致。
     * 漂了就会让音擎写成「影画N」（境界：音擎重复是精炼）。
     */
    for (const c of report.charSummary ?? []) {
      const g = channelReports.flatMap((ch) => ch.golds).find((x) => x.itemId === c.itemId);
      if (!g) continue;
      if (c.itemType !== g.itemType) {
        fatal.push(`右栏 ${c.name} 的类型是 ${c.itemType}，原始记录是 ${g.itemType}：音擎要写「精炼」不是「影画」`);
      }
    }
  }

  /*
   * 抽数闭合断言：右栏所有 UP 角色的 pulls 之和 == 独家 + 独家重映的官方总抽数。
   *
   * 这两条断言是给「抽数口径」上的护栏。它被改错过两次：
   *   ① 一开始拿 `is_up === false` 的条数当「歪」，语义整个反了；
   *   ② 后来把抽数改成「只累加该角色自己那条 UP 记录的 count」，雅算出 230 —— 真实是 384。
   * 第 ② 种的症状极隐蔽：每个数字单看都像个合理值，只有**加起来**才暴露
   * （19 个 UP 只加到 1759，而官方是 2448，凭空少掉 689 抽全被「歪」藏走了）。
   *
   * 闭合成立的原因：这两个频道的每一抽都必然落在某一轮里（轮 = 一次 UP 获得及其前缀），
   * 所以「轮 total 累加」在数学上恒等于官方总抽数；换成别的口径就一定不等。
   *
   * 范围只取 `has5050 && kind === 'avatar'`：右栏只统计角色，UP 轮也只在这两个频道产生。
   * 音擎 / 常驻 / 邦布不参与（它们没有 UP 轮，也不该进这个和）。
   *
   * 官方口径取 `total_count − next_s_cur_times`（已抽，不含垫抽），与轮 total 天然对齐：
   * 垫抽是「还没换来金」的部分，不属于任何一轮。实测独家重映 90 − 14 = 76 = 琉音那轮 total。
   */
  {
    const allUpChannels = channelReports.filter((c) => c.has5050 && c.kind === 'avatar');
    // 只有原始金数/UP数确实缺少才降级；完整频道继续关闸，不能把模型算错伪装成缺数据。
    const upChannels = allUpChannels.filter(c => !c.integrity.missingDetails && !c.integrity.missingStats);
    for (const c of upChannels) {
      if (!c.integrity.complete) fatal.push(`${c.label}：原始金记录与官方抽数不一致，不能确认只是明细缺失，请检查数据与抽数口径`);
      const sum = c.rounds.reduce((s, r) => s + r.total, 0);
      if (c.integrity.complete && sum !== c.effectivePulls) {
        fatal.push(`${c.label}：完整明细的 UP 轮抽数 ${sum} ≠ 官方已抽 ${c.effectivePulls}，轮次模型或抽数口径错误`);
      }
    }
    if (upChannels.length) {
      const names = upChannels.map((c) => c.label).join(' + ');
      const official = upChannels.reduce((s, c) => s + c.effectivePulls, 0);
      /*
       * **只累加角色**。右栏现在也装音擎，但音擎的 UP 抽数属于音擎频段，
       * 与这里比对的「独家 + 独家重映」不是同一批抽。把它们一起加进来
       * 会让这个和凭空多出音擎频段的那几百抽（实测 3038 ≠ 2448）。
       */
      const ours = (report.charSummary ?? [])
        .filter((c) => c.isUp && c.itemType !== 'ItemType_Weapon')
        .reduce((s, c) => s + c.pulls, 0);
      // 右栏是跨频道合计，缺频道时不能拿它与完整频道子集相比较。
      if (upChannels.length === allUpChannels.length && ours !== official) {
        fatal.push(
          `右栏 UP 角色抽数合计 ${ours} ≠ ${names} 官方已抽 ${official}：` +
          `抽数口径错了（必须是「该角色各轮 total 累加」，含期间歪出的抽，不能只取 UP 那条的 count）`,
        );
      }
      /*
       * 兜底：万一所有角色都没被认成 UP（比如 has5050 标记丢了），
       * 上面那条会因为 0 ≠ official 而报警，不会静默通过。这里再显式挡一次
       * 「官方有抽数但一个 UP 轮都没有」——那种情况说明轮次模型根本没跑起来。
       */
      const roundCount = upChannels.reduce((s, c) => s + c.rounds.length, 0);
      if (roundCount === 0 && official > 0) {
        fatal.push(`右栏 ${names} 官方有 ${official} 抽，但一轮都没解析出来：轮次模型没跑起来`);
      }
    }
  }

  /*
   * 详情条分母断言：防「分母退化」与「不同抽数画出同样长度」。
   *
   * 分母是详情条唯一的量值来源，写错了不会报错、只会静默把长条压成一样长
   * （改前 `/100` 就是这个症状：1440 独家 merged 里 104 抽和 159 抽都是 948.11px）。
   * 三条检查：
   *
   * ① **分母必须 ≥ 该视图最长行的 pulls。** 小于它就意味着有行超出 100%，
   *    前端 `Math.min(1, …)` 会把它悄悄截成满格，两条不同的抽数画出一样的长度。
   * ② **分母必须 ≥ 该频道 pityCap。** 这是「单条记录的频道不许必然满格」那条口径的
   *    实现方式：独家重映只有 1 行 76 抽，若分母退化成 76，它就恒为 100%。
   * ③ **同一视图里 pulls 不同的两行，条宽必须能区分。** 用和前端完全相同的公式复算
   *    `max(minPx, (轨道宽−34) × pct)`，同一档宽度下若有两条不同 pulls 落到同一个像素值，
   *    说明它们都被 44px 保底吃掉了——那是保底的正常行为，**但不同 pulls 必须来自保底**
   *    （都在 44px 时才允许相等），不能是分母算错导致的封顶。
   *
   * 这里只算**逻辑比例**（不含轨道宽），所以用「比例值」而不是像素：
   * 比例相同且都不是保底钳制 → 报错。
   */
  {
    const minPx = CFG.numbers.detailBarMinPx;
    if (!(minPx > 0)) {
      fatal.push(`numbers.detailBarMinPx(${minPx}) 不是正数：详情条会塌成 0 宽`);
    }
    for (const ch of CFG.channels) {
      const c = channelReports.find((x) => x.id === ch.id);
      if (!c) continue;
      const d = details[ch.id];
      if (!d) {
        fatal.push(`频道 ${ch.label} 没有 details 条目：详情面板会空白`);
        continue;
      }
      for (const mode of ['all', 'merged']) {
        const rows = d[mode];
        const divisor = d.divisor?.[mode];
        if (!rows.length) continue;
        if (!(divisor > 0)) {
          fatal.push(`频道 ${ch.label} 的 ${mode} 视图分母 ${divisor} 不是正数：条宽无法计算`);
          continue;
        }
        const maxPulls = rows.reduce((m, r) => Math.max(m, r.pulls ?? 0), 0);
        if (divisor < maxPulls) {
          fatal.push(
            `频道 ${ch.label} 的 ${mode} 视图分母 ${divisor} < 最长行 ${maxPulls} 抽：` +
            '超出的行会被截成满格，不同抽数画出同样长度',
          );
        }
        if (ch.pityCap != null && divisor < ch.pityCap) {
          fatal.push(
            `频道 ${ch.label} 的 ${mode} 视图分母 ${divisor} < pityCap ${ch.pityCap}：` +
            '单条记录的频道会必然满格（分母退化）',
          );
        }
        /*
         * 比例去重：同一比例值上出现**不同 pulls** 就是「不同抽数画成一样长」。
         * 允许相等的情形只有一种——两行都被 minPx 保底钳制，此时比例不生效。
         * 判断方法：该行的原始条宽 `(轨道−34) × pct` 是否小到连 minPx 都不到。
         * 轨道宽未知（随视口变），所以用 1440 的实测轨道 982.1 做参照：
         * 只要 `(982.1−34) × pct < minPx`，这一行在 1440 就是保底钳制的。
         */
        const REF_TRACK = 982.1; // 1440 实测 .detail-track 宽
        const clamped = (pct) => (REF_TRACK - 34) * pct < minPx;
        const seen = new Map();
        for (const r of rows) {
          const pct = Math.max(0, Math.min(1, (r.pulls ?? 0) / divisor));
          const key = pct.toFixed(6);
          if (!seen.has(key)) seen.set(key, []);
          seen.get(key).push({ name: r.name, pulls: r.pulls, clamped: clamped(pct) });
        }
        for (const [, group] of seen) {
          const pulls = new Set(group.map((g) => g.pulls));
          if (pulls.size <= 1) continue;
          if (group.every((g) => g.clamped)) continue; // 全被保底钳制，长度相同是刻意的
          const names = group.map((g) => `${g.name} ${g.pulls}抽`).join('、');
          fatal.push(
            `频道 ${ch.label} 的 ${mode} 视图有不同抽数却同条宽：${names}` +
            `（都算成 ${group[0].pulls} 抽 / 分母 ${divisor} 的比例）`,
          );
        }
      }
    }
  }

  /*
   * 右栏 tip 明细断言（`gains`）：防的是「tip 与行内数字互相打脸」。
   *
   * 两条独立校验：
   *
   * ① **`Σgains[].total` 必须等于行内 `pulls`。**
   *    tip 一次获得一行，全部加起来就是行内那个总数；不等说明有获得漏进/漏出了 gains
   *    （比如 side 被当成了独立一轮，或某轮的 total 被重复计）。
   *
   * ② **`losses` 里不许出现「十连副金」造成的歪。**
   *    判定方法：某轮 `losses` 有理，但该轮其实是 `guar`（歪来自上一轮带出的保底）而不是
   *    `off > 0`（本轮自己歪），就会出现「tip 说歪了、行内 lostRounds 却没算它」。
   *    实测反例：南宫羽 `side` 有猫又但 `off = 0`、`lostRounds = 0`；
   *    若把 side 掺进 losses，tip 会写「45 抽（1 抽歪「猫又」）」而行内那一格是空的。
   *    这里用「同一角色 Σ(有 losses 的轮数) ≤ lostRounds」来兜：
   *    `guar` 轮自己没有任何 losts，所以只要有人把 side 掺进来，这个不等式立刻被打破。
   */
  {
    for (const c of report.charSummary ?? []) {
      if (!c.isUp) continue;
      const gains = c.gains ?? [];
      const sum = gains.reduce((s, g) => s + (g.total ?? 0), 0);
      if (sum !== c.pulls) {
        fatal.push(
          `右栏 ${c.name} 的 tip 明细合计 ${sum} 抽 ≠ 行内 ${c.pulls} 抽：` +
          `gains 有遗漏或重复（每次获得必须恰好一条，且 total 之和等于 pulls）`,
        );
      }
      const withLoss = gains.filter((g) => (g.losses ?? []).length > 0).length;
      if (withLoss > c.lostRounds) {
        fatal.push(
          `右栏 ${c.name} 有 ${withLoss} 次获得在 tip 里写了歪出明细，但它只有 ${c.lostRounds} 轮歪：` +
          `疑似把十连副金（round.side）混进了 losses——side 的语义是「下一轮的保底已被吃掉」，不是这一轮歪`,
        );
      }
    }
  }

  /*
   * 非 UP 角色 tip 来源断言（`sources`）：防「tip 少写一影 / 多写一影」。
   *
   * 右栏 tip 对非 UP 角色是**逐影列举**（本体：… / 影画1：…），所以条数必须正好等于影画数 + 1。
   * 少一条 tip 就少一行、多一条就凭空多一影；两种都不会报错，只会安静地显示错内容。
   *
   * 为什么这条断言值得存在：`sources` 来自三处（轮 losts / 轮 side / 常驻 golds），
   * 任何一处漏遍历（比如忘了常驻频道、或者 side 的 recordTime 没补上导致排序错）
   * 都会让某个角色的条数对不上。而 `appearances` 是另一条独立路径数出来的
   * （跨全部频段数 avatar 金），拿它当标尺正好能抓到这类漏洞。
   *
   * 注意**不能拿 `portraits` 当标尺**：portraits = appearances − 1，用它反推等于
   * 把两个本就该独立的量绑在一起，断言会退化成「sources = sources」。
   */
  {
    for (const c of report.charSummary ?? []) {
      if (c.isUp) continue;
      const n = (c.sources ?? []).length;
      if (n !== c.appearances) {
        const kinds = (c.sources ?? []).map((s) => s.kind).join(',') || '（空）';
        fatal.push(
          `右栏 ${c.name} 的来源 ${n} 条 ≠ 出现 ${c.appearances} 次：` +
          `tip 会少写或多写影画（来源明细：${kinds}）。` +
          '三处来源必须全覆盖——轮 losts / 轮 side / 常驻 golds，且只收 ItemType_Avatar',
        );
      }
    }
  }

  /*
   * 「本频道首个金」断言：防「tip 里有不止一个 / 一个都没有」。
   *
   * 判据是定义（该频道 all 视图时间最早那行），所以：
   *   - **行的频道有金 → 恰好 1 行被标**（0 行说明判定失效，2 行说明排序坏了）
   *   - **没有金的频道**（音擎回响只在垫抽、没有 S 记录）→ 0 行，这是合法的
   *   - **merged 视图不标**：合并视图的行代表 UP 轮，第三行写「本轮」，语义已经完整，
   *     硬塞「首个金」会和三行模板打架。非 has5050 频道两个视图共用同一批行对象，
   *     所以那里 merged 也会带上标记——那是同一行，不是第二行。
   */
  {
    for (const ch of CFG.channels) {
      const d = details[ch.id];
      if (!d) continue;
      const marked = (d.all ?? []).filter((r) => r.firstGold);
      const hasGold = (d.all ?? []).length > 0;
      if (hasGold && marked.length !== 1) {
        fatal.push(
          `频道 ${ch.label} 的 all 视图有 ${marked.length} 行被标成「本频道首个金」` +
          `（${(d.all ?? []).length} 行金）：有金的频道必须恰好 1 行，` +
          '判据是「该频道时间最早那行」，不是 count === sort',
        );
      }
      if (!hasGold && marked.length !== 0) {
        fatal.push(`频道 ${ch.label} 没有金，却有 ${marked.length} 行「本频道首个金」`);
      }
      const mergedMarked = (d.merged ?? []).filter((r) => r.firstGold);
      if (ch.has5050 && mergedMarked.length > 0) {
        fatal.push(
          `频道 ${ch.label} 的 merged 视图有 ${mergedMarked.length} 行被标成「本频道首个金」：` +
          '合并视图写「本轮」，不该出现首金措辞',
        );
      }
    }
  }

  /*
   * 左栏「本体 / 影画N」标记断言：防「左右两栏对同一个角色说两套话」。
   *
   * 三条独立校验：
   *
   * ① **左栏每一行的 `portrait` 必须等于右栏同一 itemId 那一条的编号。**
   *    编号是从 `charSummary().gains/sources` 建表回贴的，正常情况恒等；
   *    一旦有人把左栏改成「按频道从 1 数」，这条立刻全线失败（实测会报出几十条）。
   *    这条断言的存在意义就是：左栏编号一旦漂移，**构建就挂**，而不是安静地显示错内容。
   *
   * ② **左栏某 itemId 的最高编号 == 右栏该角色的 `portraits`。**
   *    例：蕾米埃尔 2 影 → 左栏最高必须是「影画2」。这条是①的独立补刀——
   *    ① 只证明「查表查到了」，②证明「表里装的东西本身对」。
   *
   * ③ **音擎 / 邦布行不许有标记。** 术语错误：音擎重复是精炼、邦布没有影画。
   *
   * 编号查不到（null）也当失败：那意味着某个角色行在右栏里找不到对应记录，
   * 渲染出来 tip 第一行就光秃秃一个名字，用户以为漏了。
   */
  {
    const byId = new Map((report.charSummary ?? []).map((c) => [c.itemId, c]));
    const maxSeen = new Map(); // itemId → 左栏见过的最高编号
    let mismatch = 0;
    let nonAvatarMarked = 0;
    const mismatchSamples = [];

    for (const ch of CFG.channels) {
      const d = details[ch.id];
      if (!d) continue;
      for (const mode of ['all', 'merged']) {
        for (const r of d[mode] ?? []) {
          const isAvatar = r.itemType === 'ItemType_Avatar';
          if (!isAvatar) {
            if (r.portrait != null) nonAvatarMarked += 1;
            continue;
          }
          if (r.portrait == null) {
            mismatch += 1;
            if (mismatchSamples.length < 5) mismatchSamples.push(`${ch.label}/${mode} ${r.name} 编号查不到`);
            continue;
          }
          const sum = byId.get(r.itemId);
          if (!sum) {
            mismatch += 1;
            if (mismatchSamples.length < 5) mismatchSamples.push(`${ch.label}/${mode} ${r.name} 右栏没有这个角色`);
            continue;
          }
          /*
           * 右栏这一条记录是第几只。
           *
           * **取 `gains ∪ sources`，不能按 `isUp` 二选一**（与 core.js 的
           * `portraitIndex()` 同一口径）。UP 角色在常驻池里也会出：
           * `gains` 只装「当 UP 的那几轮」，那只常驻的在 `sources` 里，
           * 只查 `gains` 会得到「查不到」并误报成两栏对不上。
           * 断言要独立核对，但它独立的是**数据来源**（这里重新排一遍），
           * 不是「另立一套口径」——口径只能有一份。
           */
          const merged = new Map();
          for (const g of sum.gains ?? []) merged.set(`${g.recordTime}|${g.sort ?? 0}`, g);
          for (const s of sum.sources ?? []) merged.set(`${s.recordTime}|${s.sort ?? 0}`, s);
          const ordered = [...merged.values()]
            .sort((a, b) => (a.recordTime ?? 0) - (b.recordTime ?? 0) || ((a.sort ?? 0) - (b.sort ?? 0)));
          const i = ordered.findIndex((g) => g.recordTime === r.recordTime && (g.sort ?? 0) === (r.sort ?? 0));
          const expect = i < 0 ? null : (i === 0 ? '本体' : `影画${i}`);
          if (expect !== r.portrait) {
            mismatch += 1;
            if (mismatchSamples.length < 5) {
              mismatchSamples.push(`${ch.label}/${mode} ${r.name}: 左栏「${r.portrait}」≠ 右栏「${expect ?? '查不到'}」`);
            }
            continue;
          }
          const n = i;
          if (!maxSeen.has(r.itemId) || n > maxSeen.get(r.itemId)) maxSeen.set(r.itemId, n);
        }
      }
    }

    if (mismatch > 0) {
      fatal.push(
        `左栏「本体/影画N」与右栏对不上 ${mismatch} 行：${mismatchSamples.join('；')}。` +
        '编号必须从 charSummary 的 gains/sources 回贴，不许在左栏按频道各自从 1 数',
      );
    }
    let portraitMismatch = 0;
    const portraitSamples = [];
    for (const [itemId, n] of maxSeen) {
      const c = byId.get(itemId);
      if (!c) continue;
      if (n !== c.portraits) {
        portraitMismatch += 1;
        if (portraitSamples.length < 5) {
          portraitSamples.push(`${c.name}: 左栏最高影画${n}，右栏 portraits=${c.portraits}`);
        }
      }
    }
    if (portraitMismatch > 0) {
      fatal.push(
        `左栏最高影画编号与右栏 portraits 不一致 ${portraitMismatch} 个角色：${portraitSamples.join('；')}。` +
        '两栏必须用同一份全局编号（跨全部频段、按获得时间排序）',
      );
    }
    if (nonAvatarMarked > 0) {
      fatal.push(
        `有 ${nonAvatarMarked} 行音擎 / 邦布被标了「本体/影画」：` +
        '音擎重复是精炼、邦布没有影画，这些行不许有该标记',
      );
    }
  }

  /*
   * 右栏欧非标记断言：防「标记与行内数字互相打脸」。
   *
   * ① **只许 UP 角色有标记。** 非 UP 角色没有抽数，标了就是 0 抽 = 极欧的胡说。
   * ② **标记必须与行内数字自洽。** 逐行用 `pulls / (upRounds × luckExpectPerUp)`
   *    复算倍率、再独立落一次档，与 `luck` 对不上说明判定用错了字段
   *    （比如还在拿 pulls / upRounds 去比阈值，那是已作废的旧口径）。
   * ③ **档位表必须真从 config 读、且是一张单调阶梯。** 三个检查：
   *    a) luckExpectPerUp 是正数；
   *    b) 每档都有 emoji / 正整数 count / 非空 label（渲染层直接用它，缺了就是空标记）；
   *    c) 档位覆盖互不重叠、边界严格递增——上界写反（比如 euro1 的 max 也写成 0.6）
   *       会静默让一整档角色消失，光靠「标记数看起来正常」发现不了。
   */
  {
    const rows = report.charSummary ?? [];
    const num = CFG.numbers;
    const tiers = num.luckTiers;
    const per = num.luckExpectPerUp;

    if (!(per > 0)) {
      fatal.push(`numbers.luckExpectPerUp(${per}) 不是正数：算不出期望抽数`);
    }
    if (!tiers || typeof tiers !== 'object' || !Object.keys(tiers).length) {
      fatal.push('numbers.luckTiers 缺失或为空：右栏标记没有档位可落');
    } else {
      let edge = -Infinity;
      for (const [key, t] of Object.entries(tiers)) {
        if (!t || typeof t !== 'object') {
          fatal.push(`numbers.luckTiers.${key} 不是对象`);
          continue;
        }
        if (!t.emoji) fatal.push(`numbers.luckTiers.${key} 缺 emoji：渲染层会生成空标记`);
        if (!(Number.isInteger(t.count) && t.count > 0)) {
          fatal.push(`numbers.luckTiers.${key}.count(${t.count}) 必须是正整数`);
        }
        if (!t.label) fatal.push(`numbers.luckTiers.${key} 缺 label：aria-label 会空`);
        /*
         * 区间必须单调递增、**不许重叠**。`min` 缺省表示「从负无穷开始」（只允许第一档），
         * `max` 缺省表示「到正无穷为止」（只允许最后一档）。
         *
         * 注意**允许留空隙**：euro1 上界 0.85 与 bad1 下界 1.15 之间那一段就是刻意留空的平档，
         * 「不标」正是要的效果。所以这里只拦 `min < 上一档 max`（重叠会让后一档永远落不到），
         * 不要求首尾相接——第一版断言按「必须相接」写，直接把这份合法配置判成了致命错误。
         */
        const lo = t.min ?? -Infinity;
        const hi = t.max ?? Infinity;
        if (!(lo < hi)) {
          fatal.push(`numbers.luckTiers.${key} 区间无效：[${lo}, ${hi})`);
        } else if (t.min != null && t.min < edge) {
          fatal.push(
            `numbers.luckTiers.${key}.min(${t.min}) 小于上一档的上界(${edge})：区间重叠，` +
            '后一档永远落不到，那一档的角色会静默消失',
          );
        }
        edge = hi;
      }
    }

    if (per > 0 && tiers) {
      for (const c of rows) {
        if (!c.isUp && c.luck) {
          fatal.push(`右栏 ${c.name} 不是 UP 角色却有欧非标记 ${c.luck}：非 UP 没有抽数，不该判`);
        }
        if (!report.dataIntegrity.complete) {
          if (c.luck != null) fatal.push(`右栏 ${c.name}：数据不完整时不许判欧非档`);
          continue;
        }
        if (!c.isUp) continue;
        const expect = c.upRounds * per;
        const ratio = c.pulls / expect;
        let want = null;
        for (const [key, t] of Object.entries(tiers)) {
          if (!t || typeof t !== 'object') continue;
          if (t.min != null && !(ratio > t.min)) continue;
          if (t.max != null && !(ratio < t.max)) continue;
          want = key;
          break;
        }
        if (c.luck !== want) {
          fatal.push(
            `右栏 ${c.name} 实抽 ${c.pulls} / 期望 ${expect}（${c.upRounds} 只 × ${per}）` +
            ` = 倍率 ${ratio.toFixed(3)}，应落 ${want ?? '平档'}，实际 ${c.luck ?? '平档'}：判定口径与行内数字不一致`,
          );
        }
      }
    }
  }
  return { warnings, fatal };
}
