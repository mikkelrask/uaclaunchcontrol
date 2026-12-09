import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest'
import { api } from '@/api'
import { applyModpackImport, type ApplyModpackImportOptions } from './applyModpackImport'
import type { UacModpackImport } from './types'

function context(): ApplyModpackImportOptions {
  return {
    form: { setValue: vi.fn(), getValues: vi.fn().mockReturnValue('') },
    versions: [
      {
        id: 'doom2',
        name: 'Doom II',
        slug: 'doom2',
        args: '',
        parameters: '',
        defaultIwad: 'doom2.wad',
        icon: ''
      }
    ],
    settings: {
      theme: 'dark',
      databaseLinkPresets: [],
      selectedPresetIndex: 0,
      sourcePorts: [
        { id: 'gz', name: 'GZDoom', family: 'gzdoom', executablePath: '/fixture/gzdoom' }
      ]
    },
    setFiles: vi.fn(),
    toast: vi.fn()
  }
}
const pack: UacModpackImport = {
  format: 'uac-modpack',
  version: '1.2',
  game: {
    title: 'Bundled settings',
    doomVersionSlug: 'doom2',
    sourcePort: 'gzdoom',
    protocolConfig: { configFile: 'old-machine.ini', templateHash: 'working-copy' }
  },
  files: [],
  configs: {
    'working-copy': {
      content: 'mouse3=teleport',
      fileName: 'recommended.ini',
      sourcePortFamily: 'gzdoom'
    }
  }
}
beforeEach(() => {
  vi.spyOn(api, 'writeConfigContent').mockResolvedValue()
  vi.spyOn(api, 'getModFileCatalog').mockResolvedValue([])
})
afterEach(() => vi.restoreAllMocks())

describe('bundled protocol configurations', () => {
  it('selects the bundled working snapshot independently of any mod file', async () => {
    const options = context()
    await applyModpackImport(pack, options)
    expect(api.writeConfigContent).toHaveBeenCalledWith(
      'working-copy',
      'mouse3=teleport',
      'recommended.ini'
    )
    expect(options.form.setValue).toHaveBeenCalledWith('configChoice', {
      kind: 'template',
      templateHash: 'working-copy',
      sourceName: 'Bundled settings',
      sourcePortFamily: 'gzdoom'
    })
    expect(options.form.setValue).toHaveBeenCalledWith('configTemplates', [
      expect.objectContaining({ md5Hash: 'working-copy', originalFileName: 'recommended.ini' })
    ])
    expect(options.setFiles).toHaveBeenCalledWith([])
  })
  it('does not silently drop a referenced config that is absent from an old export', async () => {
    const options = context()
    await expect(applyModpackImport({ ...pack, configs: {} }, options)).rejects.toThrow(
      'does not include its contents'
    )
    expect(options.setFiles).not.toHaveBeenCalled()
  })
  it('stops importing when a config cannot be written rather than reporting false success', async () => {
    vi.mocked(api.writeConfigContent).mockRejectedValue(new Error('Disk full'))
    const options = context()
    await expect(applyModpackImport(pack, options)).rejects.toThrow('Disk full')
    expect(options.setFiles).not.toHaveBeenCalled()
    expect(options.toast).not.toHaveBeenCalled()
  })
})
