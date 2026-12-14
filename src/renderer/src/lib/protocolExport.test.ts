import { describe, expect, it, vi } from 'vitest'
import { buildProtocolExport } from './protocolExport'
import { parseProtocolDocument, isProtocolFileName } from './install/protocolDocument'
import type { IProtocol, ISourcePort, InsertModFile, IDoomVersion } from '@shared/schema'

const settings =
  '[Doom.LocalServerInfo.Mod]\ndarkness=0.65\nmonster_multiplier=3\n\n[Doom.Bindings]\nmouse3=teleport\n'
const protocol: IProtocol = {
  id: 'one',
  name: 'Perfect darkness',
  title: 'Perfect darkness',
  description: 'Tuned for this map',
  sourcePortId: 'uz',
  doomVersionId: 'doom2',
  files: [],
  launchParameters: '-skill 4',
  protocolConfig: {
    configFile: 'private-working.ini',
    templateHash: 'starter',
    sourcePortFamily: 'uzdoom'
  },
  screenshotPath: 'cover.png'
}
const sourcePorts: ISourcePort[] = [
  {
    id: 'uz',
    name: 'UZDoom (5.0.3)',
    family: 'uzdoom',
    version: '5.0.3',
    executablePath: '/private/computer/uzdoom'
  }
]
const doomVersions: IDoomVersion[] = [
  {
    id: 'doom2',
    slug: 'doom2',
    name: 'Doom II',
    args: '',
    parameters: '',
    defaultIwad: '/private/doom2.wad',
    icon: ''
  }
]
const files: InsertModFile[] = [
  { name: 'Map', hashValue: 'map', filePath: '/private/maps/map.wad' },
  {
    name: 'Darkness',
    hashValue: 'dark',
    configTemplate: { md5Hash: 'starter', configFile: 'starter.ini' }
  }
]
function assets() {
  return {
    snapshotProtocolConfig: vi
      .fn()
      .mockResolvedValue({ hash: 'working', content: settings, fileName: 'private-working.ini' }),
    readScreenshotContent: vi
      .fn()
      .mockResolvedValue({ fileName: 'cover.png', mimeType: 'image/png', data: 'base64-image' })
  }
}

describe('shareable protocol documents', () => {
  it('exports the active settings verbatim as JSON, with artwork, exact file order and engine version', async () => {
    const source = assets()
    const exported = await buildProtocolExport(
      { protocol, files, doomVersions, sourcePorts },
      source
    )
    expect(exported.fileName).toBe('perfect-darkness.uac-protocol')
    expect(source.snapshotProtocolConfig).toHaveBeenCalledWith('private-working.ini')
    const roundTrip = parseProtocolDocument(JSON.stringify(exported.document))
    expect(roundTrip.configs).toEqual({
      working: {
        content: settings,
        fileName: 'perfect-darkness.ini',
        name: 'Perfect darkness',
        sourcePortFamily: 'uzdoom'
      }
    })
    expect(roundTrip.game.protocolConfig?.templateHash).toBe('working')
    expect(roundTrip.game.sourcePortFamily).toBe('uzdoom')
    expect(roundTrip.game.sourcePortVersion).toBe('5.0.3')
    expect(roundTrip.game.screenshot?.data).toBe('base64-image')
    expect(roundTrip.files.map((f) => f.hashValue)).toEqual(['map', 'dark'])
    expect(roundTrip.files.some((f) => f.configHash)).toBe(false)
    expect(JSON.stringify(roundTrip)).not.toContain('/private/')
    expect(JSON.stringify(roundTrip)).not.toContain('starter')
  })
  it('fails the export when the active config is missing or still in use', async () => {
    for (const reason of ['Configuration missing', 'Close the game before exporting']) {
      const source = assets()
      source.snapshotProtocolConfig.mockRejectedValue(new Error(reason))
      await expect(buildProtocolExport({ protocol, files, sourcePorts }, source)).rejects.toThrow(
        reason
      )
    }
  })
  it('uses the configured default engine for older protocols without a pinned port', async () => {
    const result = await buildProtocolExport(
      {
        protocol: { ...protocol, sourcePortId: undefined },
        files,
        sourcePorts: [{ ...sourcePorts[0], id: 'other' }, ...sourcePorts],
        defaultSourcePortId: 'uz'
      },
      assets()
    )
    expect(result.document.game.sourcePortVersion).toBe('5.0.3')
  })
  it('does not substitute starter templates for protocols using shared settings', async () => {
    const source = assets()
    const exported = await buildProtocolExport(
      { protocol: { ...protocol, protocolConfig: undefined }, files, sourcePorts },
      source
    )
    expect(source.snapshotProtocolConfig).not.toHaveBeenCalled()
    expect(exported.document.configs).toBeUndefined()
    expect(exported.document.game.protocolConfig).toBeUndefined()
  })
  it('accepts legacy JSON documents and the new extension, and rejects malformed or unsupported versions', () => {
    for (const name of ['test.uac-protocol', 'TEST.UAC-PROTOCOL', 'legacy.json'])
      expect(isProtocolFileName(name)).toBe(true)
    expect(isProtocolFileName('test.uac-protocol.exe')).toBe(false)
    for (const version of ['1.0', '1.1', '1.2'])
      expect(
        parseProtocolDocument(
          JSON.stringify({
            format: 'uac-modpack',
            version,
            game: { title: 'Legacy', doomVersionSlug: 'doom2' },
            files: []
          })
        ).game.title
      ).toBe('Legacy')
    for (const bad of [
      null,
      {},
      {
        format: 'uac-modpack',
        version: '2.0',
        game: { title: 'Future', doomVersionSlug: 'doom2' },
        files: []
      }
    ])
      expect(() => parseProtocolDocument(JSON.stringify(bad))).toThrow('not a supported')
    expect(() => parseProtocolDocument('{invalid')).toThrow()
  })
})
