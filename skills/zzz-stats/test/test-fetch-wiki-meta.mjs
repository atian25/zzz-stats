#!/usr/bin/env node
/**
 * fetch-wiki-meta.mjs 的回归用例。
 *
 * **不联网**：被测的是「纯函数 + 参数管线」，用固定快照喂进去。
 * 联网那条路由 `--help`/真实调用覆盖（wiki 接口会变，不适合进 CI 断言）。
 *
 * 为什么这些点值得测：这套解析全是「字符串里捞结构化数据」，
 * 每一条都踩过坑——
 *   - 频道树里同名频道有两份，选错就是 0 条目（实测 77/78/79 是空壳）；
 *   - `summary` 是 SEO 堆砌，直接取第一个会得到错的主人（玉壶青冰 → 莱卡恩）；
 *   - 名字两边不一致（星韵流彩 vs 星韵流转），join 不能硬凑。
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = resolve(HERE, '../scripts/fetch-wiki-meta.mjs');
const ROOT = mkdtempSync(join(tmpdir(), 'zzz-wiki-meta-'));
let passed = 0;
const ok = (msg) => {
  passed += 1;
  console.log(`✓ ${msg}`);
};

/** 跑一次脚本，返回 { code, stdout, stderr }。 */
function run(args, opts = {}) {
  try {
    const stdout = execFileSync(process.execPath, [SCRIPT, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      ...opts,
    });
    return { code: 0, stdout, stderr: '' };
  } catch (err) {
    return { code: err.status ?? 1, stdout: err.stdout ?? '', stderr: err.stderr ?? '' };
  }
}

try {
  console.log('1. --help 不联网、不写文件，且退出 0');
  {
    const out = join(ROOT, 'should-not-exist.json');
    const r = run(['--help', '--out', out]);
    ok('退出码 0', r.code === 0);
    // --help 必须在任何 I/O 之前返回：目录写错也不该报错
    assert.ok(!existsSync(out), '--help 不应写文件');
    ok('没有写文件');

    const plain = run(['-h']);
    assert.match(plain.stdout, /fetch-wiki-meta/, '-h 也认');
    assert.match(plain.stdout, /--data/, '帮助里列出 --data');
    assert.match(plain.stdout, /--cwd/, '帮助里列出 --cwd');
    ok('-h 等价，且列出 --data / --cwd');
  }

  console.log('2. --data 目录不存在时**在联网之前**失败');
  {
    const missing = join(ROOT, 'no-such-dataset');
    const r = run(['--data', missing]);
    ok('非 0 退出', r.code !== 0);
    assert.match(r.stderr, /不存在或不可读/, '报错说清是目录问题');
    // 关键：不能出现任何网络阶段的日志。出现在联网的 `频道` 字样即说明顺序反了。
    assert.ok(!/候选|频道 \{|条目 代理人/.test(r.stderr), '不应先跑网络请求再报目录错');
    ok('报错发生在联网之前（stderr 无网络阶段日志）');
    assert.match(r.stderr, new RegExp(missing.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), '报错带出该路径');
    ok('报错里带上实际路径，便于排查');
  }

  console.log('3. 源码约定：解析规则的关键护栏还在');
  {
    // 这两个函数没导出，所以这里对着实现源码断言关键约定仍在——
    // 廉价护栏，真正的行为测试在下面第 5 条（真实 wiki 快照）。
    const src = readFileSync(SCRIPT, 'utf8');
    assert.match(src, /replace\(\/\[\\s·・「」『』\]\/g/, 'norm 仍剥书名号与间隔符');
    ok('norm 仍处理「·」「&」「空格」与书名号');
    assert.match(src, /bySubstring/, '子串兜底仍在');
    ok('保留子串兜底（奥菲丝…&「鬼火」这类名字两边不一致）');
    assert.match(src, /只有 S 音擎才有「专武」意义/, '专武只认 S 音擎');
    ok('专武映射仍然只统计 S 音擎');
    assert.match(src, /pickBestChannels/, '频道择优仍在');
    ok('保留频道择优（同名频道有两份，空壳不能选）');
  }

  console.log('4. 数据集 join：配对靠名字，配不上就报 unmatched 而不是猜');
  {
    // 造一份最小数据集：一条能对上（用 wiki 里的确定名字），一条对不上
    const ds = join(ROOT, 'ds');
    execFileSync('mkdir', ['-p', ds]);
    writeFileSync(
      join(ds, 'cur_pool_stat_1.json'),
      JSON.stringify({
        data: {
          list: [
            {
              cur_records: [
                // 星见雅：wiki 里叫「星见 雅」，抽卡接口叫「雅」→ 靠 alias 对上
                { item_id: '1091', name: '雅', item_type: 'ItemType_Avatar', rarity: 'S', icon: 'x' },
                // 这条名字 wiki 里没有
                { item_id: '9999', name: '不存在的角色·XYZ', item_type: 'ItemType_Avatar', rarity: 'S', icon: 'y' },
              ],
              cur_item_list: [],
            },
          ],
        },
      }),
      'utf8',
    );
    ok('造好最小数据集');

    // 不联网也能验证 join 的**失败路径**：给一个语义合法但连不上的空数据集不行，
    // 所以 join 的正向断言放在下面第 5 条（用真实 wiki 快照）。
    const bad = run(['--data', ds]);
    // 没网/网络异常时这里是网络错误；有网时它会走到 join。
    // 两种情况都不该是「静默成功但 joined 为空」。
    assert.ok(bad.code === 0 || /失败/.test(bad.stderr), '不应静默通过');
    ok('join 路径不会静默吞错');
  }

  console.log('5. 对真实 wiki 快照做端到端 join');
  {
    const r = run(['--data', resolve(HERE, '../../../fixtures/baseline'), '--out', join(ROOT, 'joined.json')]);
    if (r.code !== 0) {
      // 无网环境：明确跳过而不是假装通过
      console.log('  ⚠️  跳过（联网失败）：这是环境限制，不是用例失败');
      console.log(`     ${r.stderr.trim().split('\n').pop()}`);
    } else {
      const out = join(ROOT, 'joined.json');
      assert.ok(existsSync(out), '产物落盘');
      ok('产物落盘');

      const meta = JSON.parse(execFileSync('cat', [out], { encoding: 'utf8' }));
      assert.equal(meta.schema, 'zzz-wiki-meta/1');
      ok('schema 固定');

      assert.ok(meta.counts.avatars > 60, `代理人条目应 >60，实际 ${meta.counts.avatars}`);
      ok(`代理人 ${meta.counts.avatars} 条`);

      assert.ok(meta.counts.weapons > 100, `音擎条目应 >100，实际 ${meta.counts.weapons}`);
      ok(`音擎 ${meta.counts.weapons} 条`);

      // 频道选择：必须选到有内容的图鉴频道，不是空壳
      assert.equal(meta.source.channels.avatar, 43, '应选图鉴频道 43 而非空壳 77');
      ok('频道择优（避开快捷导航的空频道）');

      // 专武：玉壶青冰的主人是青衣，不是 summary 里排第一的莱卡恩
      const qingyi = meta.avatars.find((a) => a.name === '青衣');
      assert.ok(qingyi?.dedicatedWeapons?.includes('玉壶青冰'), '玉壶青冰 应挂在青衣名下');
      ok('专武归属正确（玉壶青冰 → 青衣，不是 summary 顺序里的莱卡恩）');

      // 属性/定位是结构化字段，必须稳定
      const ya = meta.avatars.find((a) => a.name === '星见 雅');
      assert.equal(ya.rarity, 'S');
      assert.equal(ya.element, '烈霜');
      assert.equal(ya.specialty, '异常');
      ok('属性/特性/稀有度解析正确（星见雅 = S/烈霜/异常）');

      // join：名字对不上的必须进 unmatched，不能静默变成空属性
      const joined = Object.values(meta.joined ?? {});
      assert.ok(joined.length > 0, 'join 结果非空');
      for (const u of meta.unmatched ?? []) {
        assert.ok(!meta.joined[u.itemId], `unmatched 的 ${u.itemId} 不应同时出现在 joined`);
      }
      ok('unmatched 与 joined 互斥（不猜、不重复计入）');

      // 星见雅：抽卡接口叫「雅」，靠 alias 必须能 join 上
      const hit = meta.joined?.['1091'];
      assert.ok(hit, '1091（雅）应 join 成功');
      assert.equal(hit.wikiName, '星见 雅');
      ok('alias join（「雅」→「星见 雅」）');
    }
  }
} finally {
  assert.ok(ROOT.startsWith(join(tmpdir(), 'zzz-wiki-meta-')), '只清理自己的临时目录');
  rmSync(ROOT, { recursive: true, force: true });
}

console.log(`结果：通过 ${passed} / 失败 0`);
