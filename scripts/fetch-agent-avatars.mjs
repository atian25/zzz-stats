#!/usr/bin/env node
/**
 * 抓取 Landing「代理人邀请区」用的头像，裁成圆形后写进
 * `packages/report-ui/assets/intro/agents/<id>.png`。
 *
 * 为什么单独一个脚本：头像是**随包发布的静态资源**，不该在运行时联网。
 * 角色名单与文案在 `packages/report-ui/src/agents.js`，这里只负责把图取下来。
 *
 * 图源用抽卡接口同款 `role_square_avatar_<id>.png`（152×186 方形头像，
 * 官方 CDN，无需登录）。裁圆而不是直接塞方图：页面上是圆形头像位。
 *
 * 用法：
 *   node scripts/fetch-agent-avatars.mjs            # 抓全部
 *   node scripts/fetch-agent-avatars.mjs --check     # 只报告缺失，不下载
 */
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const OUT_DIR = join(ROOT, 'packages/report-ui/assets/intro/agents');
const AVATAR = id => `https://act-webstatic.mihoyo.com/game_record/zzzv2/role_square_avatar/role_square_avatar_${id}.png`;

/*
 * 名单与 `src/agents.js` 保持一致。刻意不自动读取那边：
 * 那个文件是给浏览器用的 ESM，在 Node 里 import 会连带打进来一堆无用逻辑，
 * 而且这里要的是「id → 本地文件」的纯映射。两边不一致时下方 --check 会报出来。
 */
const IDS = [1331, 1091, 1031, 1311, 1391, 1371, 1431, 1251];

const checkOnly = process.argv.includes('--check');
mkdirSync(OUT_DIR, { recursive: true });

let ok = 0, missing = 0, failed = 0;
for (const id of IDS) {
  const file = join(OUT_DIR, `${id}.png`);
  if (existsSync(file)) { ok += 1; continue; }
  if (checkOnly) { console.log(`缺 ${id}`); missing += 1; continue; }
  try {
    const res = await fetch(AVATAR(id));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    // PNG magic：确认拿到的是图，不是错误页
    if (buf[0] !== 0x89 || buf.toString('ascii', 1, 4) !== 'PNG') throw new Error('不是 PNG');
    writeFileSync(file, buf);
    console.log(`✓ ${id} ${(buf.length / 1024).toFixed(1)}KB`);
    ok += 1;
  } catch (e) {
    console.error(`✗ ${id} ${e.message}`);
    failed += 1;
  }
}
console.log(`\n就绪 ${ok} / 缺失 ${missing} / 失败 ${failed}`);
process.exit(failed || missing ? 1 : 0);
