import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'

const runner = readFileSync(new URL('./deploy-production.mjs', import.meta.url), 'utf8')
function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'uac-deploy-test-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const repo = join(directory, 'repo')
  const remote = join(directory, 'remote.git')
  const log = join(directory, 'commands.jsonl')
  mkdirSync(join(repo, 'scripts'), { recursive: true })
  mkdirSync(join(repo, 'pages/functions/api'), { recursive: true })
  mkdirSync(join(repo, 'worker'))
  writeFileSync(join(repo, 'scripts/deploy-production.mjs'), runner)
  writeFileSync(join(repo, 'pages/functions/api/data.js'), 'export const originalFunction = true\n')
  writeFileSync(join(repo, 'worker/worker.js'), 'export default {}\n')
  writeFileSync(join(repo, 'production.json'), JSON.stringify({ accountId: 'test-account', targets: {
    production: { kind: 'pages', project: 'fixture', cwd: 'pages', output: 'static' },
    collector: { kind: 'worker', project: 'fixture-collector', cwd: 'worker' }
  } }))
  const git = args => {
    const r = spawnSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
      '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8' })
    assert.equal(r.status, 0, r.stderr)
    return r.stdout.trim()
  }
  git(['init', '-b', 'main'])
  git(['init', '--bare', remote])
  git(['add', '.'])
  git(['commit', '-m', 'fixture'])
  git(['remote', 'add', 'origin', remote])
  git(['push', 'origin', 'main'])
  const fakeNpm = join(directory, 'npm.mjs')
  const fakeWrangler = `const fs=require('node:fs');
    fs.appendFileSync(process.env.TEST_LOG,JSON.stringify(['wrangler',...process.argv.slice(2)])+'\\n');
    if(!process.argv.includes('--dry-run')) { if(!process.env.TEST_UPLOAD)throw new Error('Unexpected upload'); fs.writeSync(1,'https://abc123.fixture.pages.dev\\nCurrent Version ID: 12345678-1234-1234-1234-123456789abc\\n'); }`
  writeFileSync(fakeNpm, `import fs from 'node:fs'; import assert from 'node:assert/strict';
    fs.appendFileSync(process.env.TEST_LOG, JSON.stringify(process.argv.slice(2))+'\\n');
    assert(!fs.existsSync('untracked-secret.txt'));
    if(process.argv[2]==='ci') { fs.mkdirSync('node_modules/wrangler/bin',{recursive:true});
      fs.writeFileSync('node_modules/wrangler/bin/wrangler.js', ${JSON.stringify(fakeWrangler)}); }
    else { assert(fs.readFileSync('pages/functions/api/data.js','utf8').includes('originalFunction'));
      fs.mkdirSync('pages/static',{recursive:true});fs.writeFileSync('pages/static/index.html','fixture'); }
  `)
  const env = { ...process.env, npm_execpath: fakeNpm, TEST_LOG: log }
  delete env.NODE_TEST_CONTEXT
  const run = (args, extraEnv = {}) => spawnSync(process.execPath, [join(repo, 'scripts/deploy-production.mjs'), ...args], {
    cwd: repo, encoding: 'utf8', env: { ...env, ...extraEnv }
  })
  return { repo, git, run, log }
}

test('rejects dirty tracked source before any build or upload', t => {
  const f = fixture(t)
  writeFileSync(join(f.repo, 'worker/worker.js'), 'changed')
  assert.notEqual(f.run(['--dry-run']).status, 0)
  assert.equal(existsSync(f.log), false)
})
test('rejects a commit that has not been pushed to main', t => {
  const f = fixture(t)
  writeFileSync(join(f.repo, 'new.txt'), 'new')
  f.git(['add', 'new.txt']); f.git(['commit', '-m', 'unpublished'])
  const r = f.run(['--dry-run'])
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /HEAD must match/)
  assert.equal(existsSync(f.log), false)
})
test('builds only committed source, including Pages Functions, without uploading in dry-run', t => {
  const f = fixture(t)
  writeFileSync(join(f.repo, 'untracked-secret.txt'), 'must never enter the deployment')
  const r = f.run(['--dry-run'])
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(readFileSync(f.log, 'utf8').trim().split('\n').map(JSON.parse), [
    ['ci', '--no-fund', '--no-audit'], ['run', 'check']
  ])
})
test('a collector dry-run compiles without uploading or calling collection', t => {
  const f = fixture(t)
  const r = f.run(['collector', '--dry-run'])
  assert.equal(r.status, 0, r.stderr)
  const commands = readFileSync(f.log, 'utf8').trim().split('\n').map(JSON.parse)
  assert.deepEqual(commands.at(-1), ['wrangler', 'deploy', '--dry-run'])
})

function healthStub(repo, status) {
  const preload = join(repo, '..', 'health.mjs')
  writeFileSync(preload, `globalThis.fetch = async (url) => {
    if (url !== 'https://abc123.fixture.pages.dev/') throw new Error('Unexpected health URL');
    return new Response('fixture', {status: ${status}});
  };`)
  return { TEST_UPLOAD: 'true', NODE_OPTIONS: `--import ${JSON.stringify(pathToFileURL(preload).href)}` }
}

test('records the immutable deployment URL and successful verification', t => {
  const f = fixture(t)
  const r = f.run([], healthStub(f.repo, 200))
  assert.equal(r.status, 0, r.stderr)
  const files = readdirSync(join(f.repo, '.wrangler/deployments'))
  const receipt = JSON.parse(readFileSync(join(f.repo, '.wrangler/deployments', files[0]), 'utf8'))
  assert.equal(receipt.commit, f.git(['rev-parse', 'HEAD']))
  assert.equal(receipt.deploymentUrl, 'https://abc123.fixture.pages.dev')
  assert.equal(receipt.verification, 'passed')
})
test('retains a pending receipt when the uploaded deployment fails verification', t => {
  const f = fixture(t)
  const r = f.run([], healthStub(f.repo, 503))
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /Deployment completed but verification returned HTTP 503/)
  const files = readdirSync(join(f.repo, '.wrangler/deployments'))
  const receipt = JSON.parse(readFileSync(join(f.repo, '.wrangler/deployments', files[0]), 'utf8'))
  assert.equal(receipt.deploymentUrl, 'https://abc123.fixture.pages.dev')
  assert.equal(receipt.verification, 'pending')
})
