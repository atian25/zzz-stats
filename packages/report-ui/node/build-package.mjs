import { buildSync } from 'esbuild';
import { fileURLToPath } from 'node:url';
const dir = fileURLToPath(new URL('../', import.meta.url));
buildSync({ absWorkingDir: dir, entryPoints: ['src/index.jsx'], outdir: 'dist', bundle: true,
  format: 'esm', platform: 'neutral', target: ['es2022'],
  external: ['react', 'react-dom', 'react-dom/*', 'echarts', 'echarts/*', 'echarts-for-react'],
  minify: false, sourcemap: true });
