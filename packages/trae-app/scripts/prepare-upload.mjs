#!/usr/bin/env node
/**
 * 出「能部署的发布包」：`trae-app prepare-release` + 一处必须的清理。
 *
 * ## 为什么不能直接用 `trae-app prepare-release`
 *
 * 平台的构建任务对 `runtime/src/` 这个目录会直接失败（实测 `BUILD_JOB_FAILED`，
 * `BackoffLimitExceeded`，pod 反复重启；把 `runtime/` 换成官方脚手架的产物就正常，
 * 单独删掉 `runtime/src/` 又恢复正常）。而这个目录本身是我们这边的副产品：
 *
 *   - 后端业务码在 `src/`，tsc 会编到 `dist/src/`；
 *   - `prepare-release` 把整个 `dist/` 复制成 `runtime/`；
 *   - 但 esbuild 早就把这些模块**内联进** `runtime/server/main.mjs` 了 ——
 *     `runtime/src/**` 是没人 import 的死文件（已 grep 确认）。
 *
 * 所以发布包里的 `runtime/src/` 只能是负担。这里删掉它再重新打 zip。
 *
 * 用法（`NEW_OUTPUT` 必须不存在）：
 *   node scripts/prepare-upload.mjs <NEW_OUTPUT> --app-id <id>
 *
 * 依赖 `zip` 命令（macOS / Linux 自带）。删掉的只是发布副本，不动工作区的 `dist/`。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const [output, ...rest] = process.argv.slice(2);
if (!output) {
  console.error('用法：node scripts/prepare-upload.mjs <NEW_OUTPUT> --app-id <id>');
  process.exit(2);
}
const target = resolve(output);
if (existsSync(target)) {
  console.error(`目标目录已存在：${target}（prepare-release 只会新建，不覆盖）`);
  process.exit(2);
}

const run = (command, args, cwd) => {
  execFileSync(command, args, { cwd, stdio: 'inherit' });
};

const appIndex = rest.indexOf('--app-id');
const appArgs = appIndex >= 0 ? ['--app-id', rest[appIndex + 1]] : [];

// 报表包的 CSS / 配置在构建期被内联进产物，先同步再打包，避免发出去的是上一版样式。
run('node', ['scripts/sync-assets.mjs'], undefined);
/*
 * 直接用 node_modules/.bin 里的 CLI，不走 `npx`：Kit 是 devDependency，
 * `npx` 那层只会多一次「本地找不到再去仓库问」的解析（还会把真正的报错包成
 * `Command failed: npx trae-app ...`，看不出是 Kit 自己的校验失败）。
 */
const kitBin = resolve('node_modules', '.bin', 'trae-app');
run(kitBin, ['prepare-release', target, ...appArgs], undefined);

const dead = join(target, 'source', 'runtime', 'src');
if (!existsSync(dead)) {
  console.error(`没有找到 ${dead}：产物结构变了，先确认 runtime/src 是否还会生成，再决定要不要还是这条清理。`);
  process.exit(1);
}
rmSync(dead, { recursive: true, force: true });

const zip = join(target, 'upload', 'package.zip');
rmSync(zip, { force: true });
run('zip', ['-qr', zip, '.', '-x', '.*'], join(target, 'source'));

console.log(JSON.stringify({ source_dir: join(target, 'upload'), stripped: 'runtime/src' }, null, 1));
