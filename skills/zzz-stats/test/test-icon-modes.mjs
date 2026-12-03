#!/usr/bin/env node
/**
 * 图标取用模式的回归：**默认 cdn**，inline 是显式动作。
 *
 * 为什么值得单独一条用例：
 *   默认模式一改，影响的是「产物体积、能否离线、以及数据里多少条目有图」三件事，
 *   而这三件事都不会报错 —— 产物照样生成、页面照样能开。
 *   唯一的区别是 HTML 里那 964 KB 还在不在、以及断网时图还亮不亮。
 *   没有断言的话，「有人把默认改回 inline」或「cdn 悄悄退化成空值」都不会被发现。
 *
 * 不联网也能跑：cdn 模式只是把 URL 写进 report.icons，**不发起任何请求**。
 * （真加载靠 packages/report-ui/test/browser.mjs 那条 CDP 验收。）
 */

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareReport } from '../../../packages/report-ui/node/prepare.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../../..');
const DS = join(ROOT, 'fixtures/baseline');

const files = {};
for (const name of readdirSync(DS)) {
  if (name.endsWith('.json')) files[name] = JSON.parse(readFileSync(join(DS, name), 'utf8'));
}

let passed = 0;
const ok = (msg) => { passed += 1; console.log(`✓ ${msg}`); };

// 1. 默认必须是 cdn
const dflt = prepareReport({ files, logWarn() {} });
assert.deepEqual(dflt.fatal, [], 'cdn 模式不应有 fatal');
ok('默认模式无 fatal');

assert.equal(dflt.icons.mode, 'cdn', `默认模式必须是 cdn，实际 ${dflt.icons.mode}`);
ok('默认模式是 cdn（icons.mode 明确标出，便于断言与排查）');

const dft = dflt.report.icons;
const dtKeys = Object.keys(dft);
assert.ok(dtKeys.length > 0, 'cdn 模式必须产出图标');
assert.ok(dtKeys.every((k) => /^(avatars|items)\/\d+$/.test(k)), 'cdn 的 key 是 dir/id 形状');
ok(`cdn 的 key 是 dir/id（${dtKeys.length} 条）`);

assert.ok(!JSON.stringify(dft).includes('base64'), 'cdn 模式不得残留 base64');
assert.ok(Object.values(dft).every((v) => /^https:\/\//.test(String(v))), 'cdn 的值必须是 https 外链');
ok('值全是 https 外链，没有内联');

// 2. 不读盘：cdn 模式即使把本地图标目录"藏起来"也必须照样出图
//    （用 inline 会 ENOSPC/ENOENT 的方式验证做不到，所以改断言「不需要 iconFiles」）
assert.equal(dflt.iconFiles, undefined, 'cdn 模式不返回 iconFiles（没有本地文件要宿主托管）');
ok('cdn 不返回 iconFiles');

// 3. 覆盖度：**结构里引用的 key 必须全部取得到值**
//    数据里有些条目从不出现在结构里（抽到了但没进任何图表/汇总），
//    它们有 URL 却没被引用是正常的 —— 反过来，被引用却取不到值才是掉图。
const urlIds = new Set();
for (const body of Object.values(files)) {
  if (body?.retcode !== undefined && body.retcode !== 0) continue;
  for (const pool of (body?.data ?? body)?.list ?? []) {
    for (const rec of [...(pool.cur_records ?? []), ...(pool.cur_item_list ?? [])]) {
      if (rec?.item_id && rec?.icon) urlIds.add(String(rec.item_id));
    }
  }
}
// 结构里实际引用到的 key（先粗收一遍，下面第 4 段会用更精确的遍历）
const referenced = [];
const scanRefs = (node) => {
  if (!node || typeof node !== 'object') return;
  for (const [k, v] of Object.entries(node)) {
    if (k === 'iconKey' || k === 'avatarKey') { if (v) referenced.push(v); }
    else scanRefs(v);
  }
};
scanRefs(dflt.report);
assert.ok(referenced.length > 0, '结构里必须有图标引用');
const dangling = referenced.filter((k) => !(k in dft));
assert.deepEqual(dangling, [], `被引用却取不到值（会显示空框）：${dangling.slice(0, 5)}`);
ok(`结构引用 ${referenced.length} 处，全部取得到值`);
const unusedIds = [...urlIds].filter((id) => !Object.keys(dft).some((k) => k.endsWith('/' + id)));
ok(`数据里另有 ${unusedIds.length} 个带图条目没进结构（正常：抽到了但未出现在任何视图）`);

// 4. 两种模式的表大小**不同是正常的**，别拿它当一致性判据：
//    cdn 表按 `dir/id` 计（avatars/1021 与 items/1021 是两条，即使指向同一个 URL），
//    inline 表按 PNG 内容 sha1 计（同样的字节只存一份）。
//    真正该一致的是**结构里引用的处数**，以及「每一处都取得到值」。
// inline 模式（导出/分享时用）——后面几段都要拿它对照
const inl = prepareReport({ files, icons: 'inline', logWarn() {} });
assert.ok(Object.keys(inl.report.icons).length > 0, 'inline 必须产出图标');

const collectRefs = (node, out = []) => {
  if (!node || typeof node !== 'object') return out;
  for (const [k, v] of Object.entries(node)) {
    if (k === 'iconKey' || k === 'avatarKey') { if (v) out.push(v); }
    else collectRefs(v, out);
  }
  return out;
};
const cdnRefs = collectRefs(dflt.report);
const inlineRefs = collectRefs(inl.report);
assert.equal(cdnRefs.length, inlineRefs.length, '两种模式在结构里挂图标的处数必须相同');
ok(`两种模式挂图标处数一致（${cdnRefs.length} 处）`);

const cdnDangling = cdnRefs.filter((k) => !(k in dft));
assert.deepEqual(cdnDangling, [], 'cdn 模式不得有取不到值的 key（否则就是空框）');
ok('cdn 模式没有悬空 key（不会出现空框）');

const inlineDangling = inlineRefs.filter((k) => !(k in inl.report.icons));
assert.deepEqual(inlineDangling, [], 'inline 模式不得有取不到值的 key');
ok('inline 模式没有悬空 key');

// inline 的表更小是去重结果，两者都必须是「引用处数的子集大小」
assert.ok(Object.keys(dft).length <= cdnRefs.length, 'cdn 表条目数不应超过引用处数');
assert.ok(Object.keys(inl.report.icons).length <= inlineRefs.length, 'inline 表条目数不应超过引用处数');
ok(`表大小 cdn ${Object.keys(dft).length} / inline ${Object.keys(inl.report.icons).length}（inline 按字节去重，天然更小）`);

// 5. inline 仍是可用的显式路径（导出/分享）
assert.ok(inl.icons.mode === undefined || inl.icons.mode !== 'cdn', 'inline 不应标成 cdn');
assert.ok(Object.values(inl.report.icons).every((v) => String(v).startsWith('data:image/png;base64,')));
ok('inline 全部是 base64（导出单文件时用）');

// 6. 两者都不许泄漏本地绝对路径
for (const [name, r] of [['cdn', dflt], ['inline', inl]]) {
  const blob = JSON.stringify(r.report.icons);
  assert.ok(!blob.includes(ROOT), `${name} 模式不得把本地路径写进产物`);
}
ok('两种模式的产物都不含本地绝对路径');

console.log(`结果：通过 ${passed} / 失败 0`);
