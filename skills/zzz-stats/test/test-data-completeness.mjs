#!/usr/bin/env node
// 三类回归：空明细、截断金记录、缺频道/历史文件。--measure 只输出实测，供改前对照。
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, mkdtempSync, mkdirSync, writeFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { computeReport } from '../assets/report/core.js';
import { buildReport } from '../scripts/build.mjs';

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
    console.log(JSON.stringify({ scenario: name, upCount: report.metrics.upCount, pullsPerUp: report.metrics.pullsPerUp, title: report.title?.name ?? null, exit: cli.status, summaryPulls: report.charSummary.filter(c => c.isUp).reduce((s,c) => s+c.pulls,0), officialPulls: up.reduce((s,c)=>s+c.effectivePulls,0), diagnostic: cli.status ? cli.stderr.trim() : (report.dataIntegrity?.message ?? null) }));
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
      assert.equal(report.metrics.upCount, name === 'complete' ? 27 : 71);
      assert.equal(report.metrics.pullsPerUp, name === 'complete' ? 87.9 : 89);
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
    console.log(`完整性回归：${passed} 场景通过`);
  }
} finally {
  // 只清本次创建且已核对的临时目录。
  assert.equal(realpathSync(work), work);
  assert.equal(dirname(work), realpathSync(tmpdir()));
  rmSync(work, { recursive: true });
}
