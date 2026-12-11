/**
 * 上一次同步结果的本地缓存。
 *
 * 为什么需要它：run 只活在服务端内存里（30 分钟 TTL，实例重启也会清空），
 * 而页面刷新会把报表的 React 状态一起丢掉——用户看到的就是「数据没了」。
 * 报表本身是用户自己的抽卡统计，存在他自己的浏览器里最省事：
 * 刷新、关标签页、服务重启都不影响，也不需要再向服务端要一次。
 *
 * 用 IndexedDB 而不是 localStorage：一份报表（含每期明细）是 MB 级，
 * localStorage 只有 5MB 且是同步写入，会卡主线程。
 *
 * **只在浏览器里用**（调用方 `web/app.tsx` 按模式分支）：宿主 iframe 的 origin 是
 * `trae-mcp-app://<实例 id>`，每次刷新都换一个，写进去的副本下次既读不到、也删不掉，
 * 只会变成清不掉的孤儿数据。宿主里的恢复走服务端（`zzz_resume`）。
 */
const DB_NAME = 'zzz-stats';
const STORE = 'reports';
const DB_VERSION = 1;
/** 只留最近一份：用户关心的是「我刚才那份」。 */
const LAST_KEY = 'last';

export interface CachedAccount {
  nickname?: string | null;
  uid?: string | null;
  avatar?: string | null;
}

export interface CachedReport {
  runId: string;
  savedAt: number;
  report: unknown;
  /**
   * 采集时的账号身份。报表的 `meta` 只有昵称与 UID，**头像是账号域的字段**，
   * 不跟着存一份，刷新后顶部绳匠格就只剩个昵称首字。
   */
  account?: CachedAccount | null;
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch {
      resolve(null);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
}

function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  return openDb().then((db) => {
    if (!db) return null;
    return new Promise<T | null>((resolve) => {
      try {
        const tx = db.transaction(STORE, mode);
        const request = work(tx.objectStore(STORE));
        request.onsuccess = () => resolve(request.result ?? null);
        request.onerror = () => resolve(null);
        tx.oncomplete = () => db.close();
        tx.onabort = () => db.close();
      } catch {
        resolve(null);
      }
    });
  });
}

/** 存下这次同步的报表与账号身份；失败（隐私模式、配额满）不影响任何流程。 */
export async function saveLastReport(runId: string, report: unknown, account: CachedAccount | null = null): Promise<void> {
  const entry: CachedReport = { runId, savedAt: Date.now(), report, account };
  await run('readwrite', (store) => store.put(entry, LAST_KEY));
}

/** 读回上一次的报表；没有就是 null。 */
export async function readLastReport(): Promise<CachedReport | null> {
  const cached = await run<CachedReport>('readonly', (store) => store.get(LAST_KEY) as IDBRequest<CachedReport>);
  if (!cached || typeof cached.runId !== 'string' || !cached.report) return null;
  return cached;
}
