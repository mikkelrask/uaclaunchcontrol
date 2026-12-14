import { beforeAll, afterAll, beforeEach, describe, it, expect, vi } from 'vitest'
import fs from 'fs-extra'
import os from 'os'
import path from 'path'
import { EventEmitter } from 'events'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'uac-config-drafts-'))
let drafts: typeof import('./config-drafts')
let sessions: typeof import('../services/configSessions')
let paths: typeof import('./paths')
let storage: typeof import('./index')
let counter = 0
const id = (): string => `draft-${++counter}`
beforeAll(async () => {
  vi.stubEnv('HOME', home)
  vi.stubEnv('USERPROFILE', home)
  vi.stubEnv('APPDATA', path.join(home, 'AppData/Roaming'))
  drafts = await import('./config-drafts')
  sessions = await import('../services/configSessions')
  paths = await import('./paths')
  storage = await import('./index')
  storage.initStorage()
})
beforeEach(async () => {
  await drafts.withConfigReferences(async () => {})
  await fs.emptyDir(paths.CFGS_DIR)
  await fs.emptyDir(paths.MODS_DIR)
  await fs.writeJSON(paths.MOD_FILE_CATALOG, [])
  await fs.writeJSON(paths.SETTINGS_FILE, {})
})
afterAll(async () => {
  await drafts.withConfigReferences(async () => {})
  vi.unstubAllEnvs()
  await fs.remove(home)
})
const file = (name: string): string => path.join(paths.CFGS_DIR, name)
async function create(name: string, owner: string): Promise<void> {
  await drafts.writeDraftConfig(name, owner, () => fs.writeFile(file(name), 'settings'))
}

describe('abandoned config draft collection', () => {
  it('removes draft templates and working revisions but leaves preexisting and unknown files alone', async () => {
    const owner = id()
    await fs.outputFile(file('preexisting.ini'), 'original')
    await create('preexisting.ini', owner)
    await fs.outputFile(file('untracked.ini'), 'unknown')
    await create('template.ini', owner)
    await create('working.ini', owner)
    expect(await drafts.releaseConfigDraft(owner)).toEqual({ removed: 2, deferred: 0 })
    expect(await fs.readdir(paths.CFGS_DIR)).toEqual(
      expect.arrayContaining(['preexisting.ini', 'untracked.ini'])
    )
    await expect(fs.readFile(file('template.ini'))).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it('keeps saved current configs, history, file templates and catalogue templates', async () => {
    const owner = id()
    for (const name of ['current.ini', 'history.ini', 'mod-template.ini', 'catalog.ini'])
      await create(name, owner)
    const custom = path.join(home, 'custom-protocols')
    await fs.ensureDir(custom)
    await fs.writeJSON(paths.SETTINGS_FILE, { modsDirectory: custom })
    await fs.writeJSON(path.join(custom, 'saved.json'), {
      protocolConfig: { configFile: 'current.ini' },
      configHistory: [{ configFile: 'history.ini' }],
      files: [{ configTemplate: { md5Hash: 'mod-template' } }]
    })
    await fs.writeJSON(paths.MOD_FILE_CATALOG, [{ configTemplate: { configFile: 'catalog.ini' } }])
    expect((await drafts.releaseConfigDraft(owner)).removed).toBe(0)
    for (const name of ['current.ini', 'history.ini', 'mod-template.ini', 'catalog.ini'])
      expect(await fs.pathExists(file(name))).toBe(true)
    await fs.remove(custom)
  })
  it('waits for every draft using a deduplicated template to leave', async () => {
    const one = id(),
      two = id()
    await create('shared.ini', one)
    await create('shared.ini', two)
    expect(await drafts.releaseConfigDraft(one)).toEqual({ removed: 0, deferred: 1 })
    expect(await fs.pathExists(file('shared.ini'))).toBe(true)
    expect((await drafts.releaseConfigDraft(two)).removed).toBe(1)
  })
  it('retains a Test config until the last running game exits', async () => {
    const owner = id(),
      one = new EventEmitter(),
      two = new EventEmitter()
    await create('tested.ini', owner)
    sessions.trackConfigSession(['-config', file('tested.ini')], one)
    sessions.trackConfigSession(['-config', file('tested.ini')], two)
    expect((await drafts.releaseConfigDraft(owner)).deferred).toBe(1)
    one.emit('close')
    await drafts.withConfigReferences(async () => {})
    expect(await fs.pathExists(file('tested.ini'))).toBe(true)
    two.emit('close')
    await drafts.withConfigReferences(async () => {})
    expect(await fs.pathExists(file('tested.ini'))).toBe(false)
  })
  it('recovers interrupted drafts but protects detached games across app restarts', async () => {
    const owner = id()
    await create('stopped.ini', owner)
    await create('detached.ini', owner)
    const marker = file('.uac-config-use-fixture.json')
    await fs.writeJSON(marker, { file: file('detached.ini'), pid: process.pid })
    await drafts.recoverConfigDrafts()
    expect(await fs.pathExists(file('stopped.ini'))).toBe(false)
    expect(await fs.pathExists(file('detached.ini'))).toBe(true)
    await fs.remove(marker)
    await drafts.recoverConfigDrafts()
    expect(await fs.pathExists(file('detached.ini'))).toBe(false)
  })
  it('does not delete anything when reference data cannot be read safely', async () => {
    const owner = id()
    await create('protected.ini', owner)
    const malformed = path.join(paths.MODS_DIR, 'broken.json')
    await fs.writeFile(malformed, '{ broken')
    await expect(drafts.releaseConfigDraft(owner)).rejects.toThrow()
    expect(await fs.pathExists(file('protected.ini'))).toBe(true)
    await fs.remove(malformed)
    expect((await drafts.releaseConfigDraft(owner)).removed).toBe(1)
  })
  it('collects late writes when a form was abandoned while an upload was in flight', async () => {
    const owner = id()
    await drafts.releaseConfigDraft(owner)
    await create('late.ini', owner)
    expect(await fs.pathExists(file('late.ini'))).toBe(false)
  })
  it('serializes saved references with cleanup and rejects saves of already-collected files', async () => {
    const owner = id()
    await create('saved.ini', owner)
    const protocol = {
      id: 'saved',
      title: 'Saved',
      name: 'Saved',
      description: '',
      files: [],
      protocolConfig: { configFile: 'saved.ini' }
    }
    await Promise.all([storage.saveProtocol(protocol), drafts.releaseConfigDraft(owner)])
    expect(await fs.pathExists(file('saved.ini'))).toBe(true)
    const abandoned = id()
    await create('gone.ini', abandoned)
    await drafts.releaseConfigDraft(abandoned)
    await expect(
      storage.saveProtocol({ ...protocol, id: 'gone', protocolConfig: { configFile: 'gone.ini' } })
    ).rejects.toThrow('no longer available')
  })
  it('promotes catalogue uploads to permanent templates', async () => {
    const owner = id()
    await create('catalogue.ini', owner)
    await drafts.writeDraftConfig('catalogue.ini', undefined, async () => {})
    await drafts.releaseConfigDraft(owner)
    expect(await fs.pathExists(file('catalogue.ini'))).toBe(true)
  })
})
