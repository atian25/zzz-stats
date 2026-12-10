/**
 * 手写的类型声明，只覆盖 `icons-cdn.mjs` 用到的入口。
 * 那份实现是从 `packages/report-ui/node/icons-cdn.mjs` 复制来的（见同目录 README 注释）。
 */
export declare function collectIconUrls(files: unknown): Map<string, string>;

export declare function makeCdnIconResolver(
  files: unknown,
  options: { assertIconId: (dir: string, id: unknown) => void },
): {
  encode: (dir: string, id: unknown) => string | null;
  resolveId: (id: unknown) => string | null;
  finish: () => {
    map: Record<string, string>;
    ids: Record<string, string>;
    files: Record<string, string>;
    unique: number;
    used: number;
    missing: number;
    mode: string;
  };
};
