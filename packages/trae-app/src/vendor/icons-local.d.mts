/**
 * `icons-local.mjs` 的类型声明。实现是纯 JS（与报表包里的解析器保持同形），
 * 这里只描述 `report.ts` 用到的那部分契约。
 */
export interface LocalIconResolver {
  encode(dir: string, id: string): string | null;
  resolveId(id: string): string | null;
  finish(): {
    map: Record<string, string>;
    ids: Record<string, string>;
    files: Record<string, string>;
    unique: number;
    used: number;
    missing: number;
    mode: string;
  };
}

export function makeLocalIconResolver(
  files: unknown,
  options: {
    assertIconId: (dir: string, id: unknown) => void;
    hasIcon: (dir: string, id: unknown) => boolean;
    basePath?: string;
  },
): LocalIconResolver;
