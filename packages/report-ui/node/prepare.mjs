/**
 * Node resource adapter. No HTML, template assembly, or legacy skill imports.
 * prepareReport({ files, cfg?, logWarn? }) accepts the 13 API response files
 * (index plus cur/hist for all six channels) and optional meta.json, as object
 * or Map. Values are raw response envelopes or unwrapped data.
 *
 * cfg omitted: reads ../assets/config/report.json anew on EVERY invocation.
 *
 * 图标有两种来源，由 `icons` 选择（**默认 'cdn'**）：
 *   - 'cdn'（默认）：直接用抽卡数据里自带的 `icon` URL 作为 `report.icons` 的值。
 *     不读本地 PNG、不下载、不内联。报表 HTML 少 ~1 MB，首屏快。
 *     绝大多数场景是「当场打开看」，后端本来就在线，没有理由背一份 base64。
 *   - 'inline'：读 ../assets/report/icons/*.png，base64 内嵌进 `report.icons`。
 *     只有「要把 HTML 单独发出去」才需要 —— 那是显式动作（导出/分享），不是默认。
 *
 * `iconUrls` 是第三种、给 HTTP 宿主用的：把图标交给宿主自己的路由
 * （`/api/icons/<sha1>.png`），配套 `iconFiles` 让宿主做静态服务。它仍按内容寻址，
 * 与 'inline' 共享同一套 sha1 key。传了 `iconUrls` 时 `icons` 被忽略。
 *
 * 三种模式的 key 形状不同（cdn 是 `dir/id`，另两种是 sha1），但消费端一致：
 * core 只把 key 贴到结构上，`report.icons[key]` 取值，渲染层当 `<img src>`。
 * 缺图时 'inline' 退占位图，'cdn' 让 key 为 null（渲染层显示空框）。
 * Nonzero API retcode throws; data/config contradictions return fatal strings.
 * The caller chooses output policy and must reject nonempty fatal.
 */
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeReport, validateReport } from '../core/index.mjs';
import { makeCdnIconResolver } from './icons-cdn.mjs';

const ASSETS_DIR = fileURLToPath(new URL('../assets/', import.meta.url));

/**
 * 包内图标的根目录。图标是随包发布的静态资产，与任何一次采集无关，
 * 所以 HTTP 宿主可以在启动时把整个目录建成「hash → 路径」的索引，不必按 run 存一张表。
 */
export const ICONS_DIR = fileURLToPath(new URL('../assets/report/icons/', import.meta.url));

/**
 * @param {{files: Record<string, unknown>|Map<string, unknown>, cfg?: object,
 *   icons?: 'cdn'|'inline', iconUrls?: (hash: string) => string,
 *   logWarn?: (message: string) => void}} args
 * @returns {{report: object, metrics: object, tags: object[], notes: string[],
 *   warnings: string[], fatal: string[], icons: {unique: number, used: number, missing: number, mode?: string},
 *   iconFiles?: Record<string, string>}}
 */
export function prepareReport({ files, cfg, icons = 'cdn', iconUrls, logWarn = (m) => console.warn(m) } = {}) {
  const CFG = cfg ?? JSON.parse(readFileSync(join(ASSETS_DIR, 'config/report.json'), 'utf8'));
  const fileMap = files instanceof Map ? Object.fromEntries(files) : (files ?? {});
  /*
   * 图标标识白名单：**两种模式共用**，不藏进某个 resolver 里。
   *
   * 以前这条只在 inline 的 `iconPath()` 里 —— 它要拼文件路径，所以必须挡穿越。
   * 但 cdn 模式同样要挡：`item_id` 会被拼成 `avatars/<id>` 当 key，
   * 再作为 `report.icons` 的键进入产物，非法值一样能污染输出。
   * 校验若只挂在某一条路径上，换默认模式就等于把这道门拆了
   * （`test-privacy.mjs` 断言的正是「读盘之前就拒绝」，它对两种模式都该成立）。
   */
  const assertIconId = (dir, id) => {
    if (!['avatars', 'items'].includes(dir) || !/^\d{1,20}$/.test(String(id))) throw new Error('非法图标标识');
  };
  function iconPath(dir, id) {
    assertIconId(dir, id);
    const root = resolve(ASSETS_DIR, 'report/icons');
    const path = resolve(root, dir, `${id}.png`);
    if (!path.startsWith(root + sep)) throw new Error('非法图标路径');
    return path;
  }
  function makeInlineIconResolver() {
    const byHash = new Map();   // sha1 → dataURL（inline）或 iconUrls(hash)（url 模式）
    const byId = new Map();     // `${dir}/${id}` → hash|null
    const paths = new Map();    // sha1 → `${dir}/${id}`（产物里的图标索引要它）
    const iconFiles = new Map();// sha1 → 绝对路径（url 模式交给宿主做静态路由）
    let missing = 0;

    const encode = (dir, id) => {
      const key = `${dir}/${id}`;
      if (byId.has(key)) return byId.get(key);
      /*
       * 图标只有 64px 一套，就在 `assets/report/icons/<dir>/`。
       * 96px 那套（原来的 `assets/avatars` / `assets/items`）已经删掉：
       * 实际显示尺寸最大 26 CSS px，DPR2 才需要 52px，64px 够用；
       * 而且 96px 本身也是从更大的原图缩出来的，不是原始资产。
       */
      const file = iconPath(dir, id);
      let buf = existsSync(file) ? readFileSync(file) : null;
      if (!buf) {
        missing += 1;
        logWarn(`  ⚠️  缺图标 assets/report/icons/${dir}/${id}.png，用占位图代替`);
        const fb = join(ASSETS_DIR, 'report/icons/items/_fallback.png');
        buf = existsSync(fb) ? readFileSync(fb) : null;
      }
      if (!buf) {
        byId.set(key, null);
        return null;
      }
      const hash = createHash('sha1').update(buf).digest('hex').slice(0, 16);
      if (!byHash.has(hash)) {
        byHash.set(hash, iconUrls ? iconUrls(hash) : `data:image/png;base64,${buf.toString('base64')}`);
        iconFiles.set(hash, file);
        /*
         * 产物里的引导脚本要能**自己**复算出同一批 key（它没有文件系统，只有一张表）。
         * 这张表按 `dir/id → sha1` 落盘，与 Node 端 `encode()` 的返回一字不差 ——
         * 浏览器和 Node 于是从同一份 sha1 出发，`report.icons` 自然也完全一致。
         */
        paths.set(hash, `${dir}/${id}`);
      }
      byId.set(key, hash);
      return hash;
    };

    /*
     * 右栏：同一个 id 到底该用哪个目录的图标，只能看文件在不在。
     *
     * 音擎频道一个频道里就有两种金：音擎（id 在 items/）和歪出来的角色（id 在 avatars/）。
     * 邦布也是 items/。所以「按频道选一次目录」必然出错，只能逐个 id 试。
     * 两个目录都没有时不报缺失警告——占位图本来就是为这种情况准备的。
     */
    const resolveId = (id) => {
      for (const dir of ['avatars', 'items']) {
        if (existsSync(iconPath(dir, id))) return encode(dir, id);
      }
      return encode('avatars', id);
    };

    return {
      encode,
      resolveId,
      finish() {
        /*
         * `ids`：`dir/id → sha1`。产物内嵌它，引导脚本据此复算 core 要的 key。
         * `_fallback` 也在这张表里（resolveId 最后会退到它），不用单独处理。
         */
        const ids = {};
        for (const [hash, key] of paths) ids[key] = hash;
        return { map: Object.fromEntries(byHash), ids, files: Object.fromEntries(iconFiles), unique: byHash.size, used: byId.size, missing };
      },
    };
  }

  const iconResolver = iconUrls || icons === 'inline'
    ? makeInlineIconResolver()
    : makeCdnIconResolver(fileMap, { assertIconId });
  const { report, notes, internals } = computeReport({ files: fileMap, cfg: CFG, icons: iconResolver });
  const resolved = iconResolver.finish();
  report.icons = resolved.map;
  const { warnings, fatal } = validateReport({ report, internals, cfg: CFG });
  return {
    report,
    metrics: internals.metrics,
    tags: internals.tags,
    notes,
    warnings,
    fatal,
    icons: {
      unique: resolved.unique,
      used: resolved.used,
      missing: resolved.missing,
      ...(resolved.mode ? { mode: resolved.mode } : {}),
    },
    ...(iconUrls ? { iconFiles: resolved.files } : {}),
  };
}
