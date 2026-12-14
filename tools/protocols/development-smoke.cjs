// React input warnings are stripped from production builds. Exercise the same
// fixture UI with the development runtime, without starting the real backend.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const root = path.resolve(__dirname, '../..')
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'uac-protocols-dev-renderer-'))

async function run() {
  try {
    const { build, loadConfigFromFile } = await import('vite')
    const loaded = await loadConfigFromFile(
      { command: 'build', mode: 'development' },
      path.join(root, 'electron.vite.config.ts')
    )
    const renderer = loaded.config.renderer
    await build({
      ...renderer,
      configFile: false,
      root: path.join(root, 'src/renderer'),
      base: './',
      mode: 'development',
      logLevel: 'warn',
      define: { ...renderer.define, 'process.env.NODE_ENV': JSON.stringify('development') },
      build: { ...renderer.build, outDir: output, emptyOutDir: true, minify: false }
    })
    const child = spawnSync(require('electron'), [path.join(__dirname, 'config-smoke.cjs')], {
      cwd: root,
      stdio: 'inherit',
      env: {
        ...process.env,
        UAC_PROTOCOLS_RENDERER: path.join(output, 'index.html'),
        UAC_CONFIGS_REQUIRE_REACT_DEV: '1'
      }
    })
    if (child.error) throw child.error
    process.exitCode = child.status ?? 1
  } finally {
    fs.rmSync(output, { recursive: true, force: true })
  }
}
run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
