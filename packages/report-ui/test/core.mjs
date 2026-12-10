import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { prepareReport, buildPageAssets, buildReport, buildLoginPage } from '../node/index.mjs';
import { computeReport } from '../core/index.mjs';
import { buildOption } from '../src/chart-option.js';
import { visibleIndices } from '../src/logic.js';

export const root = fileURLToPath(new URL('../../../', import.meta.url));
export async function loadFixture(name='baseline') {
  const dir=resolve(root,'fixtures',name), files={};
  for(const f of await readdir(dir)) if(f.endsWith('.json')) files[f]=JSON.parse(await readFile(resolve(dir,f),'utf8'));
  assert.equal(files['meta.json'].synthetic,true,'Only synthetic fixtures permitted');
  assert.match(files['meta.json'].uid,/^1000000[12]$/);
  return files;
}
export async function runCore() {
  await import('../node/build-package.mjs');
  const manifest=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
  const publicEntry=await import(new URL('../'+manifest.exports['.'].import,import.meta.url));
  for(const name of ['ZzzReport','MainChart','Summary','DetailList','buildOption']) assert.equal(typeof publicEntry[name],'function','Published '+name+' import works');
  const entrySource=await readFile(new URL('../'+manifest.exports['.'].import,import.meta.url),'utf8');
  assert.ok(!/import\s+['"][^'"]+\.css['"]/.test(entrySource),'Node-importable published entry must not import CSS');
  const files=await loadFixture(), snapshot=JSON.stringify(files);
  const result=prepareReport({files});
  assert.deepEqual(result.fatal,[]);
  const R=result.report;
  assert.equal(R.charSummary.length,39);
  const avatars=R.charSummary.filter(x=>x.itemType==='ItemType_Avatar'), weapons=R.charSummary.filter(x=>x.itemType==='ItemType_Weapon');
  assert.equal(avatars.length,26);assert.equal(weapons.length,13);
  for(let i=1;i<R.charSummary.length;i++) {
    const a=R.charSummary[i-1],b=R.charSummary[i];
    assert.ok(Number(a.isUp)>=Number(b.isUp),'UP must precede non-UP');
    if(a.isUp===b.isUp) assert.ok(a.lastTime>=b.lastTime,'Time descending across item types');
  }
  const normalize=r=>({...r,generatedAt:'normalized'});
  assert.deepEqual(normalize(prepareReport({files:new Map(Object.entries(files))}).report),normalize(R));
  const pure=computeReport({files,cfg:R.config,generatedAt:'fixture-clock'});
  assert.equal(pure.report.generatedAt,'fixture-clock');
  for(const chart of R.charts) {
    const all=buildOption({report:R,chart});
    assert.equal(all.yAxis[0].max,R.config.numbers.axisPullsMax[chart.key]);
    assert.equal(all.yAxis[1].min,0);assert.equal(all.yAxis[1].max,100);
    for(const major of R.versionFilters) {
      const majors=new Set([major]),idx=visibleIndices(chart,majors,R.versionFilters),o=buildOption({report:R,chart,majors});
      assert.deepEqual(o.series.find(s=>s.name==='winRate').data,idx.map((orig,i)=>[i,chart.winRate[orig]]));
      assert.equal(o.yAxis[0].max,all.yAxis[0].max);
    }
  }
  assert.equal(JSON.stringify(files),snapshot,'Input fixtures not mutated');
  const assets=buildPageAssets(); assert.ok(assets.javascript.length>10000);assert.ok(assets.css.length>1000);
  /*
   * 扫码入口由 SDK 自己生成，示意图是随包发布的资源。缺了会静默退回纯文字，
   * 所以这里钉住它：图必须在、必须是内嵌 data URL（首页自包含，不依赖网络）。
   */
  const loginHtml=buildLoginPage();
  assert.ok(loginHtml.includes('id="zzz-login-root"'),'login root');
  /*
   * 图与头像走**静态 URL**，不内嵌 base64：HTTP 宿主本来就能服务这些文件，
   * 内嵌只是把字节搬进 HTML（24 张头像 + 预览图会给首页加 400KB+）。
   * 这里断言地址形态，实际可达性由 server 的静态路由测试覆盖。
   */
  const demos=JSON.parse(loginHtml.match(/id="zzz-demo-images">([^<]+)<\/script>/)[1]);
  assert.ok(demos.length>=2,'demo images must ship with the package');
  assert.ok(demos.every(d=>d.label&&/^\/assets\/intro\/sample(-b)?\.jpg$/.test(d.src)),'demo image entries complete');
  const agents=JSON.parse(loginHtml.match(/id="zzz-agents">([^<]+)<\/script>/)[1]);
  assert.ok(agents.length>=10,`agent pool too small: ${agents.length}`);
  assert.ok(agents.every(a=>a.name&&a.greeting&&a.lines?.length>=2&&a.icon?.startsWith('/assets/intro/agents/')),'agent entries complete');
  assert.ok(agents.every(a=>!('image' in a)),'agent config must not carry image bytes');
  assert.equal(buildLoginPage({introImage:false}).includes('id="zzz-demo-images"'),false,'introImage:false must omit it');
  assert.equal(buildLoginPage({sampleReport:{meta:{nickname:'X'}}}).includes('id="zzz-sample-report"'),true,'sample report embeds');
  const built=buildReport({files,pageAssets:assets});assert.deepEqual(built.fatal,[]);assert.ok(built.html.includes('id="zzz-report-data"'));
  assert.equal(built.html.includes('/*__'),false);
  assert.deepEqual(normalize(JSON.parse(built.html.match(/id="zzz-report-data">([^<]+)<\/script>/)[1]).report),normalize(R));
  const up=R.charSummary.filter(c=>c.isUp);
  const switches=up.slice(1).filter((c,i)=>c.itemType!==up[i].itemType).length;
  console.log(JSON.stringify({test:'core',summary:R.charSummary.length,avatars:avatars.length,weapons:weapons.length,upItems:up.length,upTypeSwitches:switches,versions:R.versionFilters,charts:R.charts.map(c=>({key:c.key,rounds:c.rounds.length,axis:R.config.numbers.axisPullsMax[c.key]})),assets:{js:assets.javascript.length,css:assets.css.length},fatal:result.fatal},null,2));
  return {files,result,assets,built};
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) await runCore();
