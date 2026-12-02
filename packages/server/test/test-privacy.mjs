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
