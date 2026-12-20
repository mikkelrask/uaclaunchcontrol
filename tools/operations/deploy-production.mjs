// Canonical copy: uaclaunchcontrol/tools/operations/deploy-production.mjs.
// Web repositories vendor this file so each checkout can deploy independently.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const tokenAuth = args.includes('--auth=token')
const names = args.filter(arg => !arg.startsWith('--'))
if (names.length > 1 || args.some(arg => arg.startsWith('--') && !['--dry-run', '--auth=token', '--auth=oauth'].includes(arg))) {
  throw new Error('Usage: npm run deploy:production -- [target] [--dry-run] [--auth=oauth|--auth=token]')
}
const config = JSON.parse(readFileSync(join(root, 'production.json'), 'utf8'))
const targetName = names[0] ?? 'production'
const target = config.targets[targetName]
if (!target) throw new Error(`Unknown deployment target: ${targetName}`)
if (!['pages', 'worker'].includes(target.kind)) throw new Error('Unsupported deployment kind')
const npmCli = process.env.npm_execpath
if (!npmCli) throw new Error('Run this command through npm run deploy:production.')

function run(command, argv, cwd = root, env = process.env, capture = false) {
  const result = spawnSync(command, argv, { cwd, env, encoding: 'utf8',
    stdio: capture ? ['inherit', 'pipe', 'inherit'] : 'inherit', maxBuffer: 16 * 1024 * 1024 })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${command} failed (${result.status ?? result.signal})`)
  return result.stdout?.trim() ?? ''
}
const git = argv => run('git', argv, root, process.env, true)
const sha = git(['rev-parse', 'HEAD'])
if (git(['diff', '--name-only', 'HEAD', '--'])) throw new Error('Commit or stash tracked changes before deploying.')
const remoteSha = git(['ls-remote', '--exit-code', 'origin', 'refs/heads/main']).split(/\s+/)[0]
if (remoteSha !== sha) throw new Error('HEAD must match the pushed origin/main commit. No deployment was started.')

const temporary = mkdtempSync(join(tmpdir(), 'uac-production-'))
try {
  const source = join(temporary, 'source')
  mkdirSync(source)
  run('git', ['archive', '--format=tar', `--output=${join(temporary, 'source.tar')}`, sha])
  run('tar', ['-xf', join(temporary, 'source.tar'), '-C', source])
  const env = { ...process.env, ...target.buildEnv, CLOUDFLARE_ACCOUNT_ID: config.accountId,
    WRANGLER_SEND_METRICS: 'false' }
  if (!tokenAuth) {
    delete env.CLOUDFLARE_API_TOKEN
    delete env.CLOUDFLARE_API_KEY
    delete env.CLOUDFLARE_EMAIL
  } else if (!env.CLOUDFLARE_API_TOKEN) {
    throw new Error('--auth=token requires CLOUDFLARE_API_TOKEN in the environment.')
  }
  const npm = argv => run(process.execPath, [npmCli, ...argv], source, env)
  npm(['ci', '--no-fund', '--no-audit'])
  npm(['run', 'check'])
  const cwd = join(source, target.cwd ?? '.')
  const wrangler = (argv, capture = false) => run(process.execPath,
    [join(source, 'node_modules/wrangler/bin/wrangler.js'), ...argv], cwd, env, capture)
  if (target.kind === 'worker') wrangler(['deploy', '--dry-run'])
  else if (!statSync(join(cwd, target.output, 'index.html')).isFile()) throw new Error('Missing built index.html')
  if (dryRun) {
    console.log(JSON.stringify({ dryRun: true, commit: sha, target: targetName, project: target.project }))
  } else {
    const output = target.kind === 'worker'
      ? wrangler(['deploy', '--keep-vars', '--message', `Production ${sha}`], true)
      : wrangler(['pages', 'deploy', target.output, '--project-name', target.project, '--branch', 'main',
        '--commit-hash', sha, '--commit-message', `Production ${sha}`], true)
    console.log(output)
    const deploymentUrl = [...output.matchAll(/https:\/\/[a-f0-9]+\.[a-z0-9-]+\.pages\.dev/g)].at(-1)?.[0]
    const versionId = output.match(/Current Version ID:\s*([a-f0-9-]+)/i)?.[1]
    const receipt = { commit: sha, target: targetName, project: target.project, deploymentUrl, versionId,
      completedAt: new Date().toISOString(), verification: 'pending' }
    const receiptDir = join(root, '.wrangler/deployments')
    mkdirSync(receiptDir, { recursive: true })
    const receiptFile = join(receiptDir, `${Date.now()}-${targetName}.json`)
    writeFileSync(receiptFile, JSON.stringify(receipt, null, 2) + '\n')
    if (target.kind === 'pages' ? !deploymentUrl : !versionId) {
      throw new Error(`Deployment completed but its URL/version could not be read. Receipt: ${receiptFile}`)
    }
    const url = target.kind === 'pages'
      ? new URL(target.healthPath ?? '/', deploymentUrl).href : target.healthUrl
    const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(30000),
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; UACProductionCheck/1.0)' } })
    if (response.status !== (target.healthStatus ?? 200)) {
      throw new Error(`Deployment completed but verification returned HTTP ${response.status}. Receipt: ${receiptFile}`)
    }
    if (target.healthKeys) {
      const data = await response.json()
      for (const key of target.healthKeys) if (!(key in data)) throw new Error(`Live response is missing ${key}. Receipt: ${receiptFile}`)
    }
    receipt.verification = 'passed'
    receipt.verifiedUrl = url
    writeFileSync(receiptFile, JSON.stringify(receipt, null, 2) + '\n')
    console.log(`Production verified. Receipt: ${receiptFile}`)
  }
} finally {
  rmSync(temporary, { recursive: true, force: true })
}
