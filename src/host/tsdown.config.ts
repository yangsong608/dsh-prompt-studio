/** 宿主半侧：ESM / node 平台，产物 lib/index.js，不压缩。 */
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'tsdown'

const packageRoot = fileURLToPath(new URL('../../', import.meta.url))

export default defineConfig({
  name: 'dsh-prompt-studio/host',
  cwd: packageRoot,
  entry: { index: 'src/host/index.ts' },
  outDir: 'lib',
  format: 'esm',
  platform: 'node',
  dts: false,
  sourcemap: false,
  clean: false,
  outputOptions: { entryFileNames: 'index.js' },
})
