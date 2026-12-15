import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api'
import { buildProtocolClone, suggestCloneTitle } from './protocolClone'
import { applyModpackImport } from './install/applyModpackImport'
import type { ProtocolExportSource } from './protocolExport'

const named = (...titles: string[]) => titles.map((title) => ({ title, name: title }))

describe('clone names', () => {
  it('starts numbering at one, even when the edited title is new', () => {
    expect(suggestCloneTitle('Ultimate Project Brutality', [])).toBe(
      'Ultimate Project Brutality (1)'
    )
  })
  it('uses the first free suffix across all protocols, ignoring case and whitespace', () => {
    expect(
      suggestCloneTitle(
        'Ultimate Project Brutality',
        named(
          'Ultimate Project Brutality',
          ' ultimate project brutality (1) ',
          'Ultimate Project Brutality (3)'
        )
      )
    ).toBe('Ultimate Project Brutality (2)')
  })
  it('numbers a clone of a clone under the same base when present', () => {
    expect(suggestCloneTitle('Brutality (1)', named('Brutality', 'Brutality (1)'))).toBe(
      'Brutality (2)'
    )
  })
  it('preserves a numeric title without a matching base protocol', () => {
    expect(suggestCloneTitle('Doom (1993)', named('Doom (1993)'))).toBe('Doom (1993) (1)')
  })
  it('recognises legacy name-only protocols and falls back for an empty title', () => {
    expect(suggestCloneTitle('Brutality', [{ name: 'Brutality (1)' }])).toBe('Brutality (2)')
    expect(suggestCloneTitle('  ', [])).toBe('Protocol (1)')
  })
})

const source: ProtocolExportSource = {
  protocol: {
    id: 'original',
    name: 'Brutality',
    title: 'Brutality',
    description: 'My fixed mod stack',
    sourcePortId: 'uz',
    doomVersionId: 'doom2',
    launchParameters: '-skill 4',
    saveDirectory: '/my/saves/do-not-touch',
    lastLaunchedAt: '2026-12-01',
    playtimeSeconds: 100,
    protocolConfig: { configFile: 'original.ini', sourcePortFamily: 'uzdoom' },
    configHistory: [{ configFile: 'old.ini' }],
    screenshotPath: 'cover.png',
    files: []
  },
  files: [
    { name: 'Gameplay', hashValue: 'gameplay', url: 'https://example.com/gameplay' },
    { name: 'Mapset', hashValue: 'mapset' }
  ],
  doomVersions: [
    {
      id: 'doom2',
      name: 'Doom II',
      slug: 'doom2',
      defaultIwad: 'doom2.wad',
      args: '',
      parameters: '',
      icon: ''
    }
  ],
  sourcePorts: [
    {
      id: 'uz',
      name: 'UZDoom (5.0.3)',
      family: 'uzdoom',
      version: '5.0.3',
      executablePath: '/uzdoom'
    }
  ]
}
const assets = () => ({
  snapshotProtocolConfig: vi.fn().mockResolvedValue({
    hash: 'snapshot',
    content: 'mouse3=teleport',
    fileName: 'original.ini'
  }),
  readScreenshotContent: vi.fn().mockResolvedValue({
    fileName: 'cover.png',
    mimeType: 'image/png',
    data: 'base64-image'
  })
})

afterEach(() => vi.restoreAllMocks())

describe('protocol clone documents', () => {
  it('imports the current config, artwork, ordered mods and launch settings into a fresh setup', async () => {
    const before = structuredClone(source)
    const read = assets()
    const document = await buildProtocolClone(source, read, named('Brutality', 'Brutality (1)'))
    expect(document.game.title).toBe('Brutality (2)')
    expect(read.snapshotProtocolConfig).toHaveBeenCalledWith('original.ini')
    expect(document.configs?.snapshot.content).toBe('mouse3=teleport')
    expect(document.files.map((file) => file.hashValue)).toEqual(['gameplay', 'mapset'])
    expect(document.files[0].url).toBe('https://example.com/gameplay')
    for (const field of [
      'id',
      'saveDirectory',
      'configHistory',
      'lastLaunchedAt',
      'playtimeSeconds'
    ])
      expect(document.game).not.toHaveProperty(field)

    vi.spyOn(api, 'writeConfigContent').mockResolvedValue()
    vi.spyOn(api, 'importScreenshot').mockResolvedValue({ fileName: 'cloned-cover.png' })
    vi.spyOn(api, 'getModFileCatalog').mockResolvedValue([
      { id: 2, name: 'Mapset', hashValue: 'mapset', filePath: '/maps.wad' },
      { id: 1, name: 'Gameplay', hashValue: 'gameplay', filePath: '/gameplay.pk3' }
    ])
    const form = { setValue: vi.fn(), getValues: vi.fn().mockReturnValue('') }
    const setFiles = vi.fn()
    await applyModpackImport(document, {
      draftId: 'clone-draft',
      form,
      versions: source.doomVersions!,
      settings: {
        sourcePorts: source.sourcePorts,
        theme: 'dark',
        savegamesPath: '/saves',
        databaseLinkPresets: [],
        selectedPresetIndex: 0
      },
      setFiles,
      toast: vi.fn()
    })
    expect(api.writeConfigContent).toHaveBeenCalledWith(
      'snapshot',
      'mouse3=teleport',
      'brutality-2.ini',
      'clone-draft'
    )
    expect(form.setValue).toHaveBeenCalledWith(
      'configChoice',
      expect.objectContaining({ kind: 'template', templateHash: 'snapshot' })
    )
    expect(form.setValue).toHaveBeenCalledWith('description', source.protocol.description)
    expect(form.setValue).toHaveBeenCalledWith('sourcePortId', 'uz')
    expect(form.setValue).toHaveBeenCalledWith('doomVersionId', 'doom2')
    expect(form.setValue).toHaveBeenCalledWith('launchParameters', '-skill 4')
    expect(form.setValue).toHaveBeenCalledWith('screenshotPath', 'cloned-cover.png')
    expect(form.setValue).toHaveBeenCalledWith(
      'saveDirectory',
      '/saves/brutality-2',
      expect.anything()
    )
    expect(setFiles.mock.calls[0][0].map((file) => file.hashValue)).toEqual(['gameplay', 'mapset'])
    expect(source).toEqual(before)
  })

  it('supports a base-game-only protocol using shared settings', async () => {
    const read = assets()
    const document = await buildProtocolClone(
      {
        ...source,
        protocol: { ...source.protocol, protocolConfig: undefined, screenshotPath: undefined },
        files: []
      },
      read,
      []
    )
    expect(document.files).toEqual([])
    expect(document.game.protocolConfig).toBeUndefined()
    expect(document.configs).toBeUndefined()
    expect(read.snapshotProtocolConfig).not.toHaveBeenCalled()
  })

  it('fails rather than handing off a clone missing its tuned config or artwork', async () => {
    for (const method of ['snapshotProtocolConfig', 'readScreenshotContent'] as const) {
      const read = assets()
      read[method].mockRejectedValue(new Error('Cannot read asset'))
      await expect(buildProtocolClone(source, read, [])).rejects.toThrow('Cannot read asset')
    }
  })
})
