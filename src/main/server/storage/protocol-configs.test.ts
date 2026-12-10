import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest'
import fs from 'fs-extra'
import os from 'os'
import path from 'path'
import { createHash } from 'crypto'
import { EventEmitter } from 'events'
import { trackConfigSession } from '../services/configSessions'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'uac-protocol-configs-'))
let storage: typeof import('./index')
let configs: typeof import('./protocol-configs')
let cfgDir: string
beforeAll(async () => {
  vi.stubEnv('HOME', home)
  vi.stubEnv('USERPROFILE', home)
  vi.stubEnv('APPDATA', path.join(home, 'AppData/Roaming'))
  storage = await import('./index')
  configs = await import('./protocol-configs')
  storage.initStorage()
  cfgDir = storage.CFGS_DIR
  await storage.saveSettings({
    ...(await storage.getSettings()),
    sourcePorts: [
      { id: 'gz', name: 'GZDoom', family: 'gzdoom', executablePath: path.join(home, 'bin/gzdoom') },
      { id: 'other', name: 'Other', family: 'other', executablePath: path.join(home, 'bin/other') }
    ]
  })
})
afterAll(async () => {
  vi.unstubAllEnvs()
  await fs.remove(home)
})

describe('private protocol config lifecycle', () => {
  it('copies templates into independent revisions and keeps the original and saved settings intact', async () => {
    await storage.writeConfigFileContent('template', 'mouse3=grenade', 'recommended.ini')
    const first = await configs.prepareProtocolConfig('protocol', 'gz', {
      kind: 'template',
      templateHash: 'template'
    })
    await fs.writeFile(configs.storedConfigPath(first.configFile), 'mouse3=teleport')
    const replacement = await configs.prepareProtocolConfig('protocol', 'gz', {
      kind: 'template',
      templateHash: 'template'
    })
    expect(replacement.configFile).not.toBe(first.configFile)
    expect(first.configFile.endsWith('.ini')).toBe(true)
    expect(await fs.readFile(configs.storedConfigPath(first.configFile), 'utf8')).toBe(
      'mouse3=teleport'
    )
    expect(await fs.readFile(configs.storedConfigPath(replacement.configFile), 'utf8')).toBe(
      'mouse3=grenade'
    )
    expect(await storage.readConfigFileContent('template')).toBe('mouse3=grenade')
    const snapshot = await configs.snapshotProtocolConfig(first.configFile)
    expect(snapshot.content).toBe('mouse3=teleport')
    expect(snapshot.hash).toBe(createHash('md5').update('mouse3=teleport').digest('hex'))
  })
  it('copies real source port settings instead of creating an empty file', async () => {
    const file =
      process.platform === 'win32'
        ? path.join(home, 'Documents/My Games/gzdoom/gzdoom.ini')
        : process.platform === 'darwin'
          ? path.join(home, 'Library/Preferences/gzdoom.ini')
          : path.join(home, '.config/gzdoom/gzdoom.ini')
    await fs.outputFile(file, 'mouse3=grenade\nvolume=0.5')
    const config = await configs.prepareProtocolConfig('current', 'gz', { kind: 'current' })
    await fs.writeFile(configs.storedConfigPath(config.configFile), 'mouse3=teleport')
    expect(await fs.readFile(file, 'utf8')).toContain('mouse3=grenade')
    expect(config.source).toBe('current')
    await fs.outputFile(
      path.join(
        home,
        process.platform === 'win32'
          ? 'bin/gzdoom.ini'
          : process.platform === 'darwin'
            ? 'Library/Application Support/gzdoom/gzdoom.ini'
            : '.gzdoom/gzdoom.ini'
      ),
      'different settings'
    )
    await expect(
      configs.prepareProtocolConfig('ambiguous', 'gz', { kind: 'current' })
    ).rejects.toThrow('Several')
  })
  it('fails visibly for missing templates, unknown ports, incompatible configs and missing settings', async () => {
    const before = await fs.readdir(cfgDir)
    await expect(
      configs.prepareProtocolConfig('missing', 'gz', { kind: 'template', templateHash: 'gone' })
    ).rejects.toThrow('missing')
    await expect(
      configs.prepareProtocolConfig('wrong', 'gz', {
        kind: 'template',
        templateHash: 'template',
        sourcePortFamily: 'zandronum'
      })
    ).rejects.toThrow('different source port')
    await expect(
      configs.prepareProtocolConfig('missing', 'gone', { kind: 'fresh' })
    ).rejects.toThrow('source port')
    await expect(
      configs.prepareProtocolConfig('missing', 'other', { kind: 'current' })
    ).rejects.toThrow('Import config')
    expect(await fs.readdir(cfgDir)).toEqual(before)
  })
  it('refuses an older on-disk snapshot until a running game closes', async () => {
    const config = await configs.prepareProtocolConfig('running', 'gz', { kind: 'fresh' })
    const game = new EventEmitter()
    trackConfigSession(['-config', configs.storedConfigPath(config.configFile)], game)
    await expect(configs.snapshotProtocolConfig(config.configFile)).rejects.toThrow(
      'Close the game'
    )
    await fs.writeFile(configs.storedConfigPath(config.configFile), 'monster_multiplier=3')
    game.emit('close')
    expect((await configs.snapshotProtocolConfig(config.configFile)).content).toBe(
      'monster_multiplier=3'
    )
  })
  it('round-trips an empty fresh config and rejects traversal without touching other files', async () => {
    const config = await configs.prepareProtocolConfig('fresh', 'gz', { kind: 'fresh' })
    const snapshot = await configs.snapshotProtocolConfig(config.configFile)
    await storage.writeConfigFileContent(snapshot.hash, snapshot.content, snapshot.fileName)
    const imported = await configs.prepareProtocolConfig('imported', 'gz', {
      kind: 'template',
      templateHash: snapshot.hash
    })
    expect(await fs.readFile(configs.storedConfigPath(imported.configFile), 'utf8')).toBe('')
    expect(() => configs.storedConfigPath('../settings.json')).toThrow('Invalid')
    await expect(storage.writeConfigFileContent('../settings', 'x')).rejects.toThrow('Invalid')
  })
})
