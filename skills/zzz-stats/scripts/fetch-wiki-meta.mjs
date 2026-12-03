#!/usr/bin/env node
/**
 * 从米游社 wiki（baike.mihoyo.com）抓角色的**静态属性元数据**：
 * 属性 / 特性（定位）/ 阵营 / 稀有度，以及音擎→主人的专武映射。
 *
 * 为什么需要这个脚本：
 *   抽卡接口（nap_gacha_record）只给 item_id + name + icon + rarity，
 *   没有属性、没有专武、没有阵营。报表要显示「火 · 强攻」这类标签，
 *   或者按属性分组统计，就得另找一份静态数据。
 *
 * 数据来源（2026-12 实测）：
 *   1) 频道树  GET https://api-static.mihoyo.com/common/blackboard/zzz_wiki/v1/getChannelTree?app_sn=zzz_wiki
 *   2) 频道内容 GET .../v1/home/content/list?app_sn=zzz_wiki&channel_id=<id>
 *      代理人 channel_id=43，音擎=45，邦布=44（ID 会随版本变，所以运行时从频道树现查，不写死）
 *
 *   **两个参数缺一不可**：路径里的 `zzz_wiki` 来自 bundle 里的 APP_SIGN；
 *   query 里的 `app_sn=zzz_wiki` 才真正决定返回哪款游戏的频道。
 *   漏掉 query 会返回 `retcode:-2002 应用不存在`，换个 path 段直接 404。
 *
 * 已知边界（不要指望它做到）：
 *   - wiki **不提供游戏内 item_id**。条目只有 content_id（wiki 自己的编号）。
 *     所以 item_id ↔ 属性 的映射只能靠**名字**join，同名/别名要先对齐。
 *   - `summary` 字段是 SEO 关键词堆砌，**不是结构化数据**。
 *     例如「玉壶青冰」的 summary 里排第一的是「莱卡恩培养」，但它的主人其实是青衣。
 *     所以专武映射**不能**从 summary 抓，得走下面的 `dedicated` 推导。
 *   - 「虚狩」没有独立的机器可读字段：wiki 有专门词条，但正文走登录态接口
 *     （`/v1/content/info` 匿名调用回 `-2010 内容不存在`），抓不到。
 *     `summary` 关键词只能捞到零星几个，**不可靠**，见 `voidHunter` 的注释。
 *
 * 用法：
 *   node scripts/fetch-wiki-meta.mjs                        # 打到 stdout
 *   node scripts/fetch-wiki-meta.mjs --out wiki-meta.json    # 写文件
 *   node scripts/fetch-wiki-meta.mjs --data fixtures/baseline --out joined.json
 *     带上 --data 时会额外输出 `joined`（item_id → 属性/专武）与 `unmatched`
 */

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { wantsHelp, printHelp } from './cli-help.mjs';

const APP_SIGN = 'zzz_wiki';
const API = `https://api-static.mihoyo.com/common/blackboard/${APP_SIGN}/v1`;
const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

if (wantsHelp()) {
  printHelp('fetch-wiki-meta', {
    summary: '从米游社 wiki 抓角色属性/定位/阵营与专武映射（静态元数据，与抽卡数据无关）',
    options: [
      { flag: '--out <file>', desc: '写到文件；不传则打到 stdout' },
      { flag: '--data <dir>', desc: '额外把元数据 join 到该数据集的 item_id 上' },
      { flag: '--cwd <dir>', desc: '用户工作目录，--data 的相对路径相对它解析；默认当前目录' },
      { flag: '--help, -h', desc: '打印本帮助后退出，不联网、不写文件' },
    ],
    notes: [
      '只联网，不写 skill 目录，也不碰 output/。',
      '不读数据集也能跑（--data 是可选的增强）。',
      'wiki 不含游戏内 item_id，join 靠名字；对不上的会列在 unmatched，不猜。',
      '开发本仓库时用 --data fixtures/baseline。',
    ],
  });
}

/** `--cwd` 优先，否则 process.cwd()；与其它脚本同一套规则。 */
function workDir() {
  const args = process.argv.slice(2);
  const eq = args.find((a) => a.startsWith('--cwd='));
  if (eq) return resolve(eq.slice(6));
  const i = args.indexOf('--cwd');
  return resolve(i >= 0 && args[i + 1] ? args[i + 1] : process.cwd());
}

/** 频道名 → 稳定用途。ID 不写死：频道树里按 name 现查。 */
const CHANNEL_NAMES = {
  代理人: 'avatar',
  音擎: 'weapon',
  邦布: 'bangboo',
};

/** 规范化名字：wiki 用全名「艾莲·乔」，抽卡接口用短名「艾莲」。 */
function norm(s) {
  return String(s ?? '').replace(/[\s·・「」『』]/g, '');
}

async function getJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  const body = await res.json();
  if (body?.retcode !== 0) {
    throw new Error(`retcode ${body?.retcode ?? '?'}: ${body?.message ?? ''} (${url})`);
  }
  return body.data;
}

/**
 * 频道树 → { avatar: 43, weapon: 45, bangboo: 44 }。
 *
 * 同名频道在树里有多份：「快捷导航」(64) 和「游戏图鉴」(2) 下面各有一套
 * 代理人/音擎/邦布。两套 channel_id 不同，**内容也不同**——
 * 快捷导航那套是精选入口，条目数是 0；图鉴那套才是完整列表（67/105/43）。
 * 所以这里不能「取第一个」，得**按条目数择优**（见下面 pickBestChannels）。
 */
function collectChannels(node, out = {}) {
  const want = CHANNEL_NAMES[node?.name];
  if (want) (out[want] ??= []).push(node.channel_id);
  for (const child of node?.children ?? []) collectChannels(child, out);
  return out;
}

/** 逐个候选频道数条目，取最多的那个。空频道全部跳过。 */
async function pickBestChannels(candidates) {
  const picked = {};
  for (const [key, ids] of Object.entries(candidates)) {
    let best = null;
    for (const id of ids) {
      const entries = await fetchChannel(id);
      process.stderr.write(`[wiki]   候选 ${key} channel_id=${id} → ${entries.length} 条\n`);
      if (entries.length && (!best || entries.length > best.entries.length)) {
        best = { id, entries };
      }
    }
    if (!best) throw new Error(`频道 ${key} 的所有候选（${ids.join('/')}）都是空的`);
    picked[key] = best;
  }
  return picked;
}

/** 条目的 filter 字段 → { 属性: ['火'], 特性: ['强攻'], 稀有度: ['S'], 阵营: [...] } */
function parseTags(entry, channelId) {
  let ext;
  try {
    ext = JSON.parse(entry?.ext ?? '{}');
  } catch {
    return {};
  }
  const raw = ext?.[`c_${channelId}`]?.filter?.text;
  if (!raw) return {};
  let list;
  try {
    list = JSON.parse(raw);
  } catch {
    return {};
  }
  const tags = {};
  for (const item of list) {
    const text = String(item ?? '');
    const sep = text.indexOf('/');
    if (sep < 0) continue;
    const key = text.slice(0, sep);
    const value = text.slice(sep + 1);
    if (!key || !value) continue;
    (tags[key] ??= []).push(value);
  }
  return tags;
}

/** 频道内所有条目 */
async function fetchChannel(channelId) {
  const data = await getJson(`${API}/home/content/list?app_sn=${APP_SIGN}&channel_id=${channelId}`);
  // data.list 是「频道」数组，第 0 项自己带一个 list 才是条目
  return data?.list?.[0]?.list ?? [];
}

/**
 * 专武映射：音擎 → 主人。
 *
 * **不能**从 summary 抓（SEO 堆砌，顺序不可信）。这里用两条独立线索交叉：
 *   ① 音擎的 `filter` 里「特性」要和角色的「特性」一致（强攻音擎配强攻角色）；
 *   ② 音擎 summary 里出现的角色名候选，取**能对上 ①**且**出现最早**的那个。
 *
 * 为什么「出现最早」可用：summary 里 `<角色>培养` 这类 token 因为带「培养」后缀，
 * 匹配不上任何角色名，会被自然跳过；真正能命中裸名的那一段才是主人名单，
 * 且实测主人排第一（如「玉壶青冰」命中顺序是 青衣 → 狼哥(alias) → 安比 → 莱卡恩）。
 *
 * 名字匹配要放宽：`奥菲丝·马格努森&「鬼火」` 的 summary 里写的是「鬼火」，
 * 规范化后是 `奥菲丝&鬼火` 与 `鬼火` —— 既不相等也不互为别名，
 * 所以再加一条「token 是角色名的子串」的兜底（长度 ≥ 2 才允许，避免单字误命中）。
 */
function resolveDedicated(weapons, avatars) {
  const byName = new Map();
  for (const a of avatars) {
    for (const key of [a.name, a.alias]) {
      const k = norm(key);
      if (k) byName.set(k, a);
    }
  }
  /** 子串兜底：token 出现在某个角色名里 */
  const bySubstring = (token) => {
    if (token.length < 2) return null;
    let best = null;
    for (const a of avatars) {
      const full = norm(a.name);
      if (full.includes(token) && (!best || full.length < norm(best.name).length)) best = a;
    }
    return best;
  };

  const dedicated = {};
  const unresolved = [];
  for (const w of weapons) {
    if (!(w.tags['稀有度'] ?? []).includes('S')) continue; // 只有 S 音擎才有「专武」意义
    const wSpecialty = (w.tags['特性'] ?? [])[0] ?? null;
    const mentioned = [];
    for (const token of String(w.summary ?? '').split(',')) {
      const key = norm(token);
      if (!key) continue;
      const hit = byName.get(key) ?? bySubstring(key);
      if (hit && !mentioned.includes(hit.name)) mentioned.push(hit.name);
    }
    if (!mentioned.length) {
      unresolved.push({ weapon: w.name, reason: 'summary 里没有能对上的角色名', specialty: wSpecialty });
      continue;
    }
    // 特性一致的优先；同特性里取最早被提到的（即 summary 里的主人顺序）
    const sameSpecialty = mentioned.filter((name) => {
      const a = avatars.find((x) => x.name === name);
      return wSpecialty && (a?.tags['特性'] ?? []).includes(wSpecialty);
    });
    const owner = sameSpecialty[0] ?? mentioned[0];
    (dedicated[owner] ??= []).push(w.name);
    if (mentioned.length > 1) {
      // 有歧义就记下来，别假装确定
      unresolved.push({
        weapon: w.name,
        reason: '多个候选角色，已按特性一致 + 正文顺序择优',
        specialty: wSpecialty,
        candidates: mentioned,
        picked: owner,
        ambiguous: true,
      });
    }
  }
  return { dedicated, unresolved };
}

/**
 * 虚狩：wiki **没有**独立字段，只能靠 summary 关键词。
 * 实测只有「星见 雅」的 summary 里带「绝区零虚狩」。
 * 这条判定很脆，所以单独标出 `source: 'summary-keyword'`，别当权威数据用。
 */
function detectVoidHunter(entry) {
  return String(entry?.summary ?? '').includes('虚狩');
}

/**
 * 把 wiki 元数据 join 到我们自己的 `item_id` 上。
 *
 * 报表是按 `item_id` 索引图标的（见 build.mjs 的 makeIconResolver），
 * 而 wiki 只给 `content_id` + 名字，**没有游戏内 item_id**。
 * 所以只能用「既有数据集里出现过的 item_id → name」做桥：
 * 数据集的 `cur_records` / `cur_item_list` 里每条都带 name，
 * 用它跟 wiki 的 title / alias_name 对齐。
 *
 * 匹配失败的**不猜**，单独列在 `unmatched` 里——名字对不上通常意味着
 * 两边翻译不一致（实测：抽卡接口叫「星韵流彩」，wiki 叫「星韵流转」），
 * 这种只能人工确认，硬凑会把专武挂错人。
 */
function readDatasetNames(dataDir) {
  const names = new Map(); // item_id → { name, itemType, rarity }
  const files = readdirSync(dataDir).filter((f) => /^(cur|hist)_pool_stat_\d+\.json$/.test(f));
  for (const file of files) {
    let body;
    try {
      body = JSON.parse(readFileSync(join(dataDir, file), 'utf8'));
    } catch {
      continue;
    }
    for (const pool of body?.data?.list ?? []) {
      for (const rec of [...(pool.cur_records ?? []), ...(pool.cur_item_list ?? [])]) {
        const id = String(rec.item_id ?? '');
        if (!id) continue;
        names.set(id, {
          name: String(rec.name ?? '').trim(),
          itemType: rec.item_type ?? '',
          rarity: rec.rarity ?? '',
        });
      }
    }
  }
  return names;
}

function joinWithDataset(meta, dataDir) {
  const dataset = readDatasetNames(dataDir);
  const index = new Map();
  const add = (row, kind) => {
    for (const key of [row.name, row.alias]) {
      const k = norm(key);
      if (k) index.set(k, { kind, row });
    }
  };
  for (const a of meta.avatars) add(a, 'avatar');
  for (const w of meta.weapons) add(w, 'weapon');
  for (const b of meta.bangboos) add(b, 'bangboo');

  const joined = {};
  const unmatched = [];
  for (const [itemId, info] of dataset) {
    const hit = index.get(norm(info.name));
    if (!hit) {
      unmatched.push({ itemId, ...info, reason: '名字在 wiki 里找不到' });
      continue;
    }
    joined[itemId] = {
      name: info.name,
      wikiName: hit.row.name,
      kind: hit.kind,
      rarity: hit.row.rarity,
      element: hit.row.element ?? null,
      specialty: hit.row.specialty ?? null,
      faction: hit.row.faction ?? null,
      voidHunter: hit.kind === 'avatar' ? Boolean(hit.row.voidHunter) : false,
      dedicatedWeapons: hit.kind === 'avatar' ? (hit.row.dedicatedWeapons ?? []) : [],
    };
  }
  return { joined, unmatched, datasetCount: dataset.size };
}

async function main() {
  const args = process.argv.slice(2);
  const WORK_DIR = workDir();
  const argOf = (name, fallback = null) => {
    const eq = args.find((a) => a.startsWith(`--${name}=`));
    if (eq) return eq.slice(name.length + 3) || fallback;
    const i = args.indexOf(`--${name}`);
    return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
  };

  const dataDir = argOf('data');
  // 先校验目录存在再做网络请求：目录写错时不该先跑完 5 个请求才报错
  const dataPath = dataDir ? resolve(WORK_DIR, dataDir) : null;
  if (dataPath) {
    try {
      readdirSync(dataPath);
    } catch {
      throw new Error(`--data 指向的目录不存在或不可读：${dataPath}`);
    }
  }

  const tree = await getJson(`${API}/getChannelTree?app_sn=${APP_SIGN}`);
  const candidates = collectChannels(tree);
  const missing = Object.entries(CHANNEL_NAMES).filter(([, key]) => !candidates[key]?.length);
  if (missing.length) {
    throw new Error(`频道树里找不到：${missing.map(([n]) => n).join('、')}`);
  }
  const picked = await pickBestChannels(candidates);
  const channels = Object.fromEntries(Object.entries(picked).map(([k, v]) => [k, v.id]));
  process.stderr.write(`[wiki] 频道 ${JSON.stringify(channels)}\n`);

  const avatarEntries = picked.avatar.entries;
  const weaponEntries = picked.weapon.entries;
  const bangbooEntries = picked.bangboo.entries;
  process.stderr.write(
    `[wiki] 条目 代理人 ${avatarEntries.length} / 音擎 ${weaponEntries.length} / 邦布 ${bangbooEntries.length}\n`,
  );

  const pick = (e, extra = {}) => ({
    contentId: e.content_id ?? null,
    name: String(e.title ?? '').trim(),
    alias: String(e.alias_name ?? '').trim() || null,
    // wiki 自带的是**立绘/大图**，不是抽卡接口那种方形头像；直接拿来当图标会变形
    image: e.icon ?? null,
    cornerMark: e.corner_mark && e.corner_mark !== 'None' ? e.corner_mark : null,
    tags: {},
    ...extra,
  });

  const avatars = avatarEntries.map((e) => {
    const item = pick(e);
    item.tags = parseTags(e, channels.avatar);
    item.voidHunter = detectVoidHunter(e);
    item.rarity = (item.tags['稀有度'] ?? [])[0] ?? null;
    item.element = (item.tags['属性'] ?? [])[0] ?? null;
    item.specialty = (item.tags['特性'] ?? [])[0] ?? null;
    item.faction = (item.tags['阵营'] ?? [])[0] ?? null;
    return item;
  });
  const weapons = weaponEntries.map((e) => {
    const item = pick(e);
    item.tags = parseTags(e, channels.weapon);
    item.summary = String(e.summary ?? '');
    item.rarity = (item.tags['稀有度'] ?? [])[0] ?? null;
    item.specialty = (item.tags['特性'] ?? [])[0] ?? null;
    return item;
  });
  const bangboos = bangbooEntries.map((e) => {
    const item = pick(e);
    item.tags = parseTags(e, channels.bangboo);
    item.rarity = (item.tags['稀有度'] ?? [])[0] ?? null;
    return item;
  });

  const { dedicated, unresolved } = resolveDedicated(weapons, avatars);
  for (const a of avatars) {
    a.dedicatedWeapons = dedicated[a.name] ?? [];
  }

  const out = {
    schema: 'zzz-wiki-meta/1',
    source: {
      appSign: APP_SIGN,
      api: API,
      channels,
      note: 'wiki 不含游戏内 item_id；属性/专武需按名字与抽卡数据 join',
    },
    counts: {
      avatars: avatars.length,
      weapons: weapons.length,
      bangboos: bangboos.length,
      withDedicated: Object.keys(dedicated).length,
      voidHunters: avatars.filter((a) => a.voidHunter).length,
    },
    avatars,
    weapons,
    bangboos,
    unresolved,
  };

  // --data <数据集目录>：额外把元数据 join 到我们自己的 item_id 上
  if (dataPath) {
    const { joined, unmatched, datasetCount } = joinWithDataset(out, dataPath);
    out.joined = joined;
    out.unmatched = unmatched;
    out.counts.datasetItems = datasetCount;
    out.counts.joined = Object.keys(joined).length;
    process.stderr.write(
      `[wiki] join ${dataPath}：${Object.keys(joined).length}/${datasetCount} 条对上了 item_id，${unmatched.length} 条对不上\n`,
    );
    for (const u of unmatched) {
      process.stderr.write(`[wiki]   对不上 ${u.itemId} ${u.name || '(无名)'}（${u.itemType}）\n`);
    }
  }

  const outPath = argOf('out');
  const json = JSON.stringify(out, null, 2);
  if (outPath) {
    const outAbs = resolve(WORK_DIR, outPath);
    writeFileSync(outAbs, `${json}\n`);
    process.stderr.write(`[wiki] → ${outAbs}\n`);
  } else {
    process.stdout.write(`${json}\n`);
  }
  process.stderr.write(
    `[wiki] 专武解析 ${out.counts.withDedicated} 个角色 / 待人工确认 ${unresolved.filter((u) => !u.ambiguous).length} 条\n`,
  );
}

main().catch((err) => {
  console.error(`[wiki] 失败：${err.message}`);
  process.exit(1);
});
