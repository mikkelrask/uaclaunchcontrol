import { beforeAll, beforeEach, afterAll, afterEach, describe, it, expect, vi } from 'vitest'
import fs from 'fs-extra'
import os from 'os'
import path from 'path'
import { protocolFileSlug } from '@shared/slug'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'uac-protocol-names-'))
const saveRoot = path.join(home, 'saves')
let storage: typeof import('./index')
let names: typeof import('./protocol-names')
let configs: typeof import('./protocol-configs')
let drafts: typeof import('./config-drafts')
let paths: typeof import('./paths')
let count = 0
const owners: string[] = []
function owner(): string {
  const id = `name-draft-${++count}`
  owners.push(id)
  return id
}
beforeAll(async () => {
  vi.stubEnv('HOME', home)
  vi.stubEnv('USERPROFILE', home)
  vi.stubEnv('APPDATA', path.join(home, 'AppData/Roaming'))
  storage = await import('./index')
  names = await import('./protocol-names')
  configs = await import('./protocol-configs')
  drafts = await import('./config-drafts')
  paths = await import('./paths')
  storage.initStorage()
})
beforeEach(async () => {
  await fs.emptyDir(saveRoot)
  await fs.emptyDir(paths.MODS_DIR)
  await fs.emptyDir(paths.CFGS_DIR)
  await storage.saveSettings({
    ...(await storage.getSettings()),
    modsDirectory: paths.MODS_DIR,
    savegamesPath: saveRoot,
    sourcePorts: [{ id: 'uz', name: 'UZDoom', family: 'uzdoom', executablePath: '/fixture/uzdoom' }]
  })
})
afterEach(() => {
  for (const id of owners.splice(0)) names.releaseSaveDirectoryDraft(id)
})
afterAll(async () => {
  vi.unstubAllEnvs()
  await fs.remove(home)
})
const protocol = (id: string, saveDirectory: string) => ({
  id,
  title: 'Dark Hawk Down',
  name: 'Dark Hawk Down',
  description: '',
  files: [],
  saveDirectory
})

describe('readable, unique protocol paths', () => {
  it('names imported working configs after the protocol, preserving originals and old revisions', async () => {
    await storage.writeConfigFileContent('template', 'mouse3=teleport', 'recommended.ini')
    const one = await configs.prepareProtocolConfig(
      '123',
      'uz',
      { kind: 'template', templateHash: 'template' },
      owner(),
      'Dark Hawk Down'
    )
    await fs.writeFile(configs.storedConfigPath(one.configFile), 'tuned settings')
    const two = await configs.prepareProtocolConfig(
      '124',
      'uz',
      { kind: 'template', templateHash: 'template' },
      owner(),
      'Dark Hawk Down'
    )
    expect(one.configFile).toBe('dark-hawk-down.ini')
    expect(two.configFile).toBe('dark-hawk-down-1.ini')
    expect(await fs.readFile(configs.storedConfigPath(one.configFile), 'utf8')).toBe(
      'tuned settings'
    )
    expect(await storage.readConfigFileContent('template')).toBe('mouse3=teleport')
  })
  it('allocates config filenames safely for concurrent preparations, even across extensions/case', async () => {
    await fs.outputFile(path.join(paths.CFGS_DIR, 'Dark-Hawk-Down.cfg'), 'existing')
    const results = await Promise.all(
      [owner(), owner(), owner()].map((id) =>
        configs.prepareProtocolConfig(id, 'uz', { kind: 'fresh' }, id, 'Dark Hawk Down')
      )
    )
    expect(results.map((config) => config.configFile).sort()).toEqual([
      'dark-hawk-down-1.ini',
      'dark-hawk-down-2.ini',
      'dark-hawk-down-3.ini'
    ])
    expect(await fs.readFile(path.join(paths.CFGS_DIR, 'Dark-Hawk-Down.cfg'), 'utf8')).toBe(
      'existing'
    )
  })
  it('does not let an imported config key overwrite a named working copy', async () => {
    const config = await configs.prepareProtocolConfig(
      'private',
      'uz',
      { kind: 'fresh' },
      owner(),
      'Dark Hawk Down'
    )
    await fs.writeFile(configs.storedConfigPath(config.configFile), 'my tuned settings')
    await expect(
      storage.writeConfigFileContent(
        'dark-hawk-down',
        'imported settings',
        'recommended.ini',
        owner()
      )
    ).rejects.toThrow('existing config was kept')
    expect(await fs.readFile(configs.storedConfigPath(config.configFile), 'utf8')).toBe(
      'my tuned settings'
    )
    await storage.writeConfigFileContent('repeat', 'unchanged', 'recommended.ini', owner())
    await storage.writeConfigFileContent('repeat', 'unchanged', 'recommended.ini', owner())
    expect(await storage.readConfigFileContent('repeat')).toBe('unchanged')
  })
  it('uses portable fallback names for empty, reserved or very long titles', () => {
    expect(protocolFileSlug('!!!')).toBe('protocol')
    expect(protocolFileSlug('CON')).toBe('protocol-con')
    expect(protocolFileSlug('../Dark Hawk Down!')).toBe('dark-hawk-down')
    expect(protocolFileSlug('a'.repeat(1000))).toHaveLength(100)
  })
  it('checks both existing filesystem entries and saved protocols with no directory yet', async () => {
    await fs.ensureDir(path.join(saveRoot, 'dark-hawk-down'))
    await fs.writeJSON(path.join(paths.MODS_DIR, 'old.json'), protocol('old', 'dark-hawk-down-1'))
    expect(await names.suggestSaveDirectory('Dark Hawk Down', owner())).toBe(
      path.join(saveRoot, 'dark-hawk-down-2')
    )
  })
  it('gives concurrent forms separate folders without creating them', async () => {
    const [one, two] = await Promise.all([
      names.suggestSaveDirectory('Dark Hawk Down', owner()),
      names.suggestSaveDirectory('Dark Hawk Down', owner())
    ])
    expect(path.basename(one)).toBe('dark-hawk-down')
    expect(path.basename(two)).toBe('dark-hawk-down-1')
    expect(await fs.readdir(saveRoot)).toEqual([])
  })
  it('reuses the reserved folder after Test creates it and Create saves the protocol', async () => {
    const draftId = owner()
    const directory = await names.suggestSaveDirectory('Dark Hawk Down', draftId)
    await fs.outputFile(path.join(directory, 'save.zds'), 'test game save')
    expect(await names.suggestSaveDirectory('Dark Hawk Down', draftId)).toBe(directory)
    const saved = await storage.saveProtocol(protocol('one', directory), draftId)
    expect(saved.saveDirectory).toBe('dark-hawk-down')
    await drafts.releaseConfigDraft(draftId)
    expect(path.basename(await names.suggestSaveDirectory('Dark Hawk Down', owner()))).toBe(
      'dark-hawk-down-1'
    )
    expect(await fs.readFile(path.join(directory, 'save.zds'), 'utf8')).toBe('test game save')
  })
  it('rechecks suggestions on creation and keeps existing protocol paths on edit', async () => {
    const one = await storage.saveProtocol(protocol('one', 'dark-hawk-down'))
    const two = await storage.saveProtocol(protocol('two', 'dark-hawk-down'))
    expect(one.saveDirectory).toBe('dark-hawk-down')
    expect(two.saveDirectory).toBe('dark-hawk-down-1')
    expect((await storage.saveProtocol({ ...one, files: [] })).saveDirectory).toBe('dark-hawk-down')
  })
  it('finishes a queued Create before releasing its folder reservation', async () => {
    const draftId = owner()
    const directory = await names.suggestSaveDirectory('Dark Hawk Down', draftId)
    const [saved] = await Promise.all([
      storage.saveProtocol(protocol('saving', directory), draftId),
      drafts.releaseConfigDraft(draftId)
    ])
    expect(saved.saveDirectory).toBe('dark-hawk-down')
    expect(path.basename(await names.suggestSaveDirectory('Dark Hawk Down', owner()))).toBe(
      'dark-hawk-down-1'
    )
  })
  it('never reuses config filenames still referenced by saved history', async () => {
    await fs.writeJSON(path.join(paths.MODS_DIR, 'old.json'), {
      configHistory: [{ configFile: 'dark-hawk-down.ini' }]
    })
    const config = await configs.prepareProtocolConfig(
      'new',
      'uz',
      { kind: 'fresh' },
      owner(),
      'Dark Hawk Down'
    )
    expect(config.configFile).toBe('dark-hawk-down-1.ini')
  })
  it('preserves deliberately supplied custom paths', async () => {
    const custom = path.join(home, 'custom-saves')
    await fs.ensureDir(custom)
    expect((await storage.saveProtocol(protocol('manual', custom))).saveDirectory).toBe(custom)
  })
  it('releases abandoned reservations, refuses late requests, and never deletes game saves', async () => {
    const old = owner()
    await names.suggestSaveDirectory('Dark Hawk Down', old)
    await drafts.releaseConfigDraft(old)
    expect(path.basename(await names.suggestSaveDirectory('Dark Hawk Down', owner()))).toBe(
      'dark-hawk-down'
    )
    await expect(names.suggestSaveDirectory('Dark Hawk Down', old)).rejects.toThrow('closed')
    const other = owner(),
      folder = await names.suggestSaveDirectory('Another', other)
    await fs.outputFile(path.join(folder, 'save.zds'), 'keep')
    await drafts.releaseConfigDraft(other)
    expect(await fs.pathExists(path.join(folder, 'save.zds'))).toBe(true)
  })
  it('fails safely on unreadable protocol references', async () => {
    await fs.writeFile(path.join(paths.MODS_DIR, 'bad.json'), '{ broken')
    await expect(names.suggestSaveDirectory('Dark Hawk Down', owner())).rejects.toThrow()
    expect(await fs.readdir(saveRoot)).toEqual([])
  })
})
