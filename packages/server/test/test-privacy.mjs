import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
import { prepareReport } from '../../report-ui/node/prepare.mjs';
const source = readFileSync(new URL('../serve.mjs', import.meta.url), 'utf8');
const code = source.slice(source.indexOf('function redact('), source.indexOf('// ---------------------------------------------------------------- SSE'));
const ctx = vm.createContext({}); vm.runInContext(code, ctx);
for (const text of ['Cookie: short-secret', 'Authorization: Bearer synthetic-secret', '{"token":"short"}', 'TOKEN=short', 'ticket:short', 'password=short']) {
  assert.equal(ctx.redact(text), '敏感诊断信息已隐藏');
}
assert.ok(!ctx.redact('build /Users/fixture/project/file.jsx failed').includes('/Users/'));
assert.equal(ctx.redact('正在取数'), '正在取数');
const dir = new URL('../../../fixtures/baseline/', import.meta.url);
const baseline = Object.fromEntries(readdirSync(dir).filter(x => x.endsWith('.json')).map(x => [x, JSON.parse(readFileSync(new URL(x, dir)))]));
assert.deepEqual(prepareReport({ files: baseline }).fatal, []);
for (const id of ['../../../../../../docs/preview', '/tmp/private', '..\\private', '%2e%2e%2fprivate', '1'.repeat(21)]) {
  const files = structuredClone(baseline);
  function replace(value) {
    if (!value || typeof value !== 'object') return;
    if ('item_id' in value) value.item_id = id;
    for (const child of Object.values(value)) replace(child);
  }
  replace(files);
  assert.throws(() => prepareReport({ files, logWarn() {} }), /非法图标标识/);
}
console.log('Privacy regression: credential diagnostics hidden, icon traversal rejected before reads');

// 图标 URL 模式：内容寻址，且路由只认严格 hash（不拼路径，杜绝穿越）
import { createHash } from 'node:crypto';
const iconUrl = hash => `/api/icons/${hash}.png`;
const urlMode = prepareReport({ files: baseline, iconUrls: iconUrl });
const icons = urlMode.report.icons;
const hashes = Object.keys(icons);
assert.ok(hashes.length > 0, '图标 URL 模式应产出图标');
assert.ok(!JSON.stringify(icons).includes('base64'), 'URL 模式不得残留内联 base64');
assert.equal(Object.keys(urlMode.iconFiles).length, hashes.length, 'iconFiles 必须覆盖全部图标');
for (const hash of hashes) {
  assert.equal(icons[hash], iconUrl(hash), 'URL 必须由 hash 决定（内容寻址）');
  const actual = createHash('sha1').update(readFileSync(urlMode.iconFiles[hash])).digest('hex').slice(0, 16);
  assert.equal(actual, hash, '磁盘文件内容必须与 hash 一致');
}
assert.equal(prepareReport({ files: baseline }).iconFiles, undefined, '不传 iconUrls 时保持内联、不返回 iconFiles');
assert.ok(JSON.stringify(prepareReport({ files: baseline }).report.icons).includes('base64'), '默认仍是内联 base64（单文件 HTML 需要）');
const routeHash = path => /^([0-9a-f]{16})\.png$/.exec(path.slice('/api/icons/'.length))?.[1] ?? null;
assert.equal(routeHash(`/api/icons/${hashes[0]}.png`), hashes[0]);
for (const bad of ['/api/icons/../../etc/passwd', '/api/icons/x.png', '/api/icons/ABCDEF0123456789.png', `/api/icons/${hashes[0]}.jpg`, '/api/icons/']) {
  assert.equal(routeHash(bad), null, `图标路由必须拒绝 ${bad}`);
}
console.log('Icon URLs: content-addressed, host serves bytes; inline stays the default');
