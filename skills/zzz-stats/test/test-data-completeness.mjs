#!/usr/bin/env node
// 三类回归：空明细、截断金记录、缺频道/历史文件。--measure 只输出实测，供改前对照。
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, mkdtempSync, mkdirSync, writeFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { computeReport } from '@atian25/zzz-stats-report/core';
import { prepareReport as buildReport } from '@atian25/zzz-stats-report/node';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const cfg = JSON.parse(readFileSync(join(root, 'skills/zzz-stats/config/report.json')));
const load = name => Object.fromEntries(readdirSync(join(root, 'fixtures', name)).filter(n => n.endsWith('.json')).map(n => [n, JSON.parse(readFileSync(join(root, 'fixtures', name, n)))]));
const base = load('baseline');
const copy = () => structuredClone(base);
const only = keys => Object.fromEntries(keys.map(k => [k, structuredClone(base[k])]));
const trimHistory = n => {
  const files = copy(); let left = n;
  for (const p of files['hist_pool_stat_2.json'].data.list) {
    const kept = p.cur_records.slice(0, left); left -= kept.length; p.cur_records = kept;
  }
  return files;
};
const curOnly = only(['index.json', 'meta.json', 'cur_pool_stat_2.json']);
const allInCur = structuredClone(curOnly);
allInCur['cur_pool_stat_2.json'].data.list.push(...structuredClone(base['hist_pool_stat_2.json'].data.list));
const missingHist = copy(); delete missingHist['hist_pool_stat_2.json'];
const empty = copy();
for (const [name, body] of Object.entries(empty)) if (name.includes('pool_stat')) for (const p of body.data.list) p.cur_records = [];
const missingReturnStats = copy();
missingReturnStats['index.json'].data.type_stats = missingReturnStats['index.json'].data.type_stats
  .filter(t => !['GACHA_TYPE_CHARACTER_RETURN', 'GACHA_TYPE_WEAPON_RETURN'].includes(t.gacha_type));
const zeroAccount = copy();
zeroAccount['index.json'].data.type_stats = cfg.channels.filter(c => ![102, 103].includes(c.id)).map(c => ({
  gacha_type: c.enum, total_count: '0', s_count: '0', up_count: '0', next_s_cur_times: 0,
  avr_up_count: '0', has_data_vers: [],
}));
zeroAccount['index.json'].data.total_gacha_count = '0';
zeroAccount['index.json'].data.total_s_count = '0';
for (const [name, body] of Object.entries(zeroAccount)) if (name.includes('pool_stat')) body.data.list = [];
const cases = {
  'zero-account-omitted-returns': zeroAccount,
  'baseline-missing-return-stats': missingReturnStats,
  complete: base,
  'index-only': only(['index.json']),
  'three-history-golds': trimHistory(3),
  'one-history-gold': (() => { const f = trimHistory(1); for (const p of f['cur_pool_stat_2.json'].data.list) p.cur_records = []; return f; })(),
  'empty-records': empty,
  'character-cur-only': curOnly,
  'only-character-details': only(['index.json', 'meta.json', 'cur_pool_stat_2.json', 'hist_pool_stat_102.json']),
  'missing-character-history': missingHist,
  'all-character-in-cur': allInCur,
  multigold: load('multigold'),
};
const measure = process.argv.includes('--measure');
const work = mkdtempSync(join(realpathSync(tmpdir()), 'zzz-completeness-'));
let passed = 0;
try {
  for (const [name, files] of Object.entries(cases)) {
    const dir = join(work, name); mkdirSync(dir);
    for (const [file, body] of Object.entries(files)) writeFileSync(join(dir, file), JSON.stringify(body));
    const cli = spawnSync(process.execPath, [join(root, 'skills/zzz-stats/scripts/build-report.mjs'), '--data', dir, '--out', join(dir, 'report.html'), '--cwd', dir], { encoding: 'utf8' });
    const { report, internals } = computeReport({ files, cfg });
    const up = internals.channelReports.filter(c => c.has5050 && c.kind === 'avatar');
    console.log(JSON.stringify({ scenario: name, upCount: report.metrics.upCount, pullsPerUp: report.metrics.pullsPerUp, title: report.title?.name ?? null, exit: cli.status, summaryPulls: report.charSummary.filter(c => c.isUp && c.itemType !== 'ItemType_Weapon').reduce((s,c) => s+c.pulls,0), officialPulls: up.reduce((s,c)=>s+c.effectivePulls,0), diagnostic: cli.status ? cli.stderr.trim() : (report.dataIntegrity?.message ?? null) }));
    if (measure) continue;
    assert.equal(cli.status, 0, `${name}: ${cli.stderr}`);
    const zero = name === 'zero-account-omitted-returns';
    const complete = ['complete', 'multigold'].includes(name) || zero;
    assert.equal(report.dataIntegrity.complete, complete, name);
    if (zero) {
      assert.equal(report.dataIntegrity.message, '暂无抽卡记录，无法判定');
      assert.equal(report.title, null);
      assert.equal(report.metrics.upCount, 0);
      assert.equal(report.metrics.pullsPerUp, null);
      assert.equal(report.charts.length, 0);
      assert.match(cli.stderr, /index 里没有对应 type_stats/);
      assert.doesNotMatch(cli.stderr, /数据不完整/);
    } else if (complete) {
      assert.equal(report.title.name, '欧气满满大欧皇');
      /*
       * 这两个数**绑定 fixtures 基线**，换数据就要跟着改。
       * `complete` = fixtures/baseline（绳匠A），`multigold` = 绳匠B。
       * 2026-12 换成 v3.4 的新采集数据后，baseline 从 27 UP / 87.9 变成 30 UP / 87。
       */
      assert.equal(report.metrics.upCount, name === 'complete' ? 30 : 71);
      assert.equal(report.metrics.pullsPerUp, name === 'complete' ? 87 : 89);
    } else {
      assert.equal(report.title, null, name);
      assert.equal(report.metrics.pullsPerUp, null, name);
      assert.equal(report.metrics.winRate, null, name);
      assert.equal(report.tags.length, 0, name);
      assert.equal(report.charts.length, 0, name);
      assert.ok(report.charSummary.every(c => c.luck === null), name);
      assert.equal(report.dataIntegrity.message, '数据不完整，无法判定');
      assert.match(cli.stderr, /数据不完整/);
      assert.doesNotMatch(cli.stderr, /ReferenceError/);
      assert.match(readFileSync(join(dir, 'report.html'), 'utf8'), /数据不完整，无法判定/);
    }
    if (process.argv.includes('--browser') && ['index-only', 'three-history-golds', 'zero-account-omitted-returns', 'baseline-missing-return-stats'].includes(name)) {
      const browser = spawnSync(process.execPath, [join(root, 'skills/zzz-stats/test/test-report-browser.mjs'), '--data', dir, '--report', join(dir, 'report.html')], { encoding: 'utf8' });
      console.log(browser.stdout);
      assert.equal(browser.status, 0, browser.stderr);
    }
    passed++;
  }
  if (!measure) {
    // 金数/UP数齐全却抽数错误不能冒充缺明细而静默放过。
    const corrupt = copy();
    corrupt['hist_pool_stat_2.json'].data.list.find(p => p.cur_records.length).cur_records[0].count = '1';
    const result = buildReport({ files: corrupt, cfg, logWarn: () => {} });
    assert.ok(result.fatal.some(s => /抽数/.test(s)));
    assert.equal(result.report.title, null);
    const unrecognized = copy();
    for (const name of ['cur_pool_stat_2.json', 'hist_pool_stat_2.json', 'cur_pool_stat_102.json', 'hist_pool_stat_102.json']) {
      for (const p of unrecognized[name].data.list) for (const g of p.cur_records) g.is_up = false;
    }
    const unrecognizedResult = buildReport({ files: unrecognized, cfg, logWarn: () => {} });
    assert.ok(unrecognizedResult.fatal.some(s => /一轮都没解析/.test(s)));
    // 少金但抽数超官方，不能当正常缺采样降级。
    const excess = trimHistory(1);
    excess['hist_pool_stat_2.json'].data.list.find(p => p.cur_records.length).cur_records[0].count = '3000';
    assert.ok(buildReport({ files: excess, cfg, logWarn: () => {} }).fatal.length > 0);
    // 独家完整、重映缺失时，仍然检查完整独家的闭合护栏。
    const partial = copy(); delete partial['hist_pool_stat_102.json']; delete partial['cur_pool_stat_102.json'];
    const partialResult = buildReport({ files: partial, cfg, logWarn: () => {} });
    assert.equal(partialResult.fatal.length, 0);
    assert.equal(partialResult.report.title, null);
    passed += 4;

    /*
     * 「UP 角色后来又出在别的池」不能把构建挂掉。
     *
     * 真实踩过（真实账号数据，不是构造的）：'凯撒' 在独家频段当 UP 出了 1 次，
     * 之后又在常驻频段出了 1 次 → `appearances = 2`、`portraits = 1`。
     * 但 `gains` 只记「当 UP 的那几轮」、`sources` 只记「非 UP 角色的三种来源」，
     * 于是编号表当时写的是 `isUp ? gains : sources`，UP 角色在常驻的那一行
     * 查不到编号 → `portrait = null` → fatal 报「左栏「本体/影画N」与右栏对不上…编号查不到」。
     *
     * 判据是**报表自己算出来的编号**：左栏每一行必须有 `portrait`，
     * 且该角色左栏见过的最高编号必须等于右栏的 `portraits`。
     * 这里直接断言结果，不去断言实现怎么合并——实现换成别的写法也该过。
     */
    const crossPool = copy();
    const permPool = crossPool['hist_pool_stat_1.json'].data.list[0];
    /*
     * 主体要选「基线里**只出现过 1 次**的 UP 角色」：注入常驻一只后正好是
     * 「UP 1 次 + 常驻 1 次 = 2 次获得」，与真实账号撞上这个问题时的形态一致。
     *
     * **不能硬编码角色名**（这里踩过）：早先写死「凯撒」，换了一份采集数据后
     * 凯撒本来就出现了 2 次，注入后变成 3 次，断言「= 2」先挂在自己的前提上，
     * 报出来的错看着像实现坏了，实际是测试数据换了。
     * 也不能随手拿列表里第一个 UP 金——那个角色可能本来就重复过。
     */
    const allAvatarGolds = crossPool['hist_pool_stat_2.json'].data.list
      .flatMap((p) => p.cur_records ?? [])
      .filter((r) => r.item_type === 'ItemType_Avatar' && r.is_up === true);
    const appearCount = new Map();
    for (const g of allAvatarGolds) appearCount.set(g.item_id, (appearCount.get(g.item_id) ?? 0) + 1);
    const upAvatar = allAvatarGolds.find((r) => appearCount.get(r.item_id) === 1);
    assert.ok(upAvatar, '基线里应当有至少一个只出现过 1 次的 UP 角色');
    permPool.cur_records = [...permPool.cur_records, {
      ...upAvatar,
      is_up: false,
      up_tag: 'UP_TAG_NONE',
      count: '12',
      record_time: '1796000000',
      sort: '1903250000000000001',
    }];
    const crossResult = buildReport({ files: crossPool, cfg, logWarn: () => {} });
    assert.equal(crossResult.fatal.length, 0, `UP 角色又出在常驻池时构建不该失败：${crossResult.fatal.join('；')}`);
    const marked = [];
    for (const ch of cfg.channels) {
      const d = crossResult.report.details[ch.id];
      if (!d) continue;
      for (const mode of ['all', 'merged']) {
        for (const row of d[mode] ?? []) {
          if (row.itemType !== 'ItemType_Avatar') continue;
          assert.ok(row.portrait, `${ch.label}/${mode} ${row.name} 必须有「本体/影画N」编号`);
          marked.push(row);
        }
      }
    }
    const crossChar = crossResult.report.charSummary.find((c) => c.itemId === upAvatar.item_id);
    assert.equal(crossChar.appearances, 2, 'UP 一轮 + 常驻一只 = 2 次获得');
    assert.equal(crossChar.portraits, 1, '第 1 只给 0 影，之后每只 +1 影');
    const seenMax = Math.max(...marked.filter((r) => r.itemId === upAvatar.item_id)
      .map((r) => (r.portrait === '本体' ? 0 : Number(String(r.portrait).replace('影画', '')))));
    assert.equal(seenMax, crossChar.portraits, '左栏最高影画必须与右栏 portraits 一致');
    passed += 4;

    /*
     * 右栏「UP 池汇总」的构成：**角色 + 音擎，邦布不许进**。
     *
     * 用户要求「把专武的数据也补进来」，并选定「独立行、同一列表」+「范围含常驻抽到的音擎」。
     * 三条一起断言，因为它们各自都能被单独改错：
     *   ① 音擎必须出现（被改回「只收角色」就会是 0 条）；
     *   ② 邦布一条都不许有（常驻/邦布里全是邦布，口径一松就会混进来）；
     *   ③ UP 在前、非 UP 在后（用户明确要求），且每条都要有 `itemType` 供渲染层选术语。
     */
    const withWeapons = buildReport({ files: copy(), cfg, logWarn: () => {} });
    assert.equal(withWeapons.fatal.length, 0, `右栏收音擎后不该有 fatal：${withWeapons.fatal.join('；')}`);
    const summary = withWeapons.report.charSummary ?? [];
    const weapons = summary.filter((c) => c.itemType === 'ItemType_Weapon');
    const bangboo = summary.filter((c) => c.itemType === 'ItemType_Bangboo');
    assert.ok(weapons.length > 0, '右栏应当包含音擎条目（专武数据已按要求补进来）');
    assert.equal(bangboo.length, 0, '邦布没有 UP/非 UP 之分，不许进右栏');
    assert.ok(summary.every((c) => c.itemType), '每条都必须带 itemType，渲染层靠它选「影画/精炼」');
    const firstNonUp = summary.findIndex((c) => !c.isUp);
    assert.ok(firstNonUp > 0, '应当同时有 UP 与非 UP 条目');
    assert.ok(
      summary.slice(firstNonUp).every((c) => !c.isUp),
      '非 UP 的必须全部排在后面（用户要求，不许把非 UP 混在 UP 中间）',
    );
    /*
     * **组内必须按最后获得时间倒序，且角色与音擎混排。**
     *
     * 用户原话：「总体上应该按 UP 与否，再就是时间来」，并指出
     * 「现在看到专武都排在最后面了」是错的——那版多了一条「同组内角色在音擎前」，
     * 把 UP 音擎整体推到所有 UP 角色下面，时间维度的信息全丢了。
     *
     * 所以这里断言两件事：
     *   ① 每个组内 `lastTime` 单调不增（纯时间序）；
     *   ② UP 组里**音擎不集中在末尾**——否则说明那条「角色优先」又被加回来了。
     *      判据用「最后一个音擎的下标 < 组长度 − 1」，即音擎后面还有角色。
     */
    for (const up of [true, false]) {
      const group = summary.filter((c) => c.isUp === up);
      if (group.length < 3) continue;
      const times = group.map((c) => c.lastTime);
      const sorted = times.every((t, i) => i === 0 || times[i - 1] >= t);
      assert.ok(sorted, `${up ? 'UP' : '非 UP'} 组必须按最后获得时间倒序，实际 ${times.join(',')}`);
      const lastWeapon = group.map((c) => c.itemType === 'ItemType_Weapon').lastIndexOf(true);
      const lastAvatar = group.map((c) => c.itemType === 'ItemType_Weapon').lastIndexOf(false);
      if (lastWeapon >= 0 && lastAvatar >= 0) {
        assert.ok(
          lastWeapon > lastAvatar || lastWeapon < group.length - 1,
          `${up ? 'UP' : '非 UP'} 组里音擎不许整体堆在末尾（那是「角色优先」被加回来的症状）`,
        );
      }
    }
    // 音擎的重复次数在游戏里叫「精炼」，数据层仍复用 portraits 字段，渲染层换词
    assert.ok(
      weapons.every((c) => Number.isInteger(c.portraits) && c.portraits === Math.max(0, c.appearances - 1)),
      '音擎的重复次数口径必须与角色一致：出现次数 − 1',
    );
    passed += 4;

    console.log(`完整性回归：${passed} 场景通过`);
  }
} finally {
  // 只清本次创建且已核对的临时目录。
  assert.equal(realpathSync(work), work);
  assert.equal(dirname(work), realpathSync(tmpdir()));
  rmSync(work, { recursive: true });
}
