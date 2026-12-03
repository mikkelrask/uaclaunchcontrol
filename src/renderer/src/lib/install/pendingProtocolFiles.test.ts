import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  consumePendingProtocolFiles,
  PROTOCOL_FILES_PREFILL_EVENT,
  setPendingProtocolFiles
} from './pendingProtocolFiles'

afterEach(() => {
  vi.unstubAllGlobals()
  setPendingProtocolFiles(null)
})

describe('catalogue protocol prefill', () => {
  it('survives navigation and is consumed exactly once, preserving order and metadata', () => {
    const selection = {
      files: [
        { id: 2, hashValue: 'addon', configTemplate: { configFile: 'mod.cfg', md5Hash: 'cfg' } },
        { id: 1, hashValue: 'base' }
      ],
      missingFileIds: [],
      missingDependencyHashes: ['missing']
    }
    setPendingProtocolFiles(selection)
    const pending = consumePendingProtocolFiles()
    expect(pending).toEqual(selection)
    expect(pending?.files).not.toBe(selection.files)
    expect(consumePendingProtocolFiles()).toBeNull()
  })

  it('notifies an already mounted InstallPage and does not replay the selection', () => {
    const browser = new EventTarget()
    vi.stubGlobal('window', browser)
    const apply = vi.fn(() => consumePendingProtocolFiles())
    browser.addEventListener(PROTOCOL_FILES_PREFILL_EVENT, apply)

    setPendingProtocolFiles({ files: [{ id: 1 }], missingFileIds: [], missingDependencyHashes: [] })

    expect(apply).toHaveBeenCalledOnce()
    expect(apply.mock.results[0].value?.files).toEqual([{ id: 1 }])
    expect(consumePendingProtocolFiles()).toBeNull()
  })
})
