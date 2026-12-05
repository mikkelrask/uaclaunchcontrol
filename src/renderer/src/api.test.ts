import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from './api'
import type { IAppSettings } from '@shared/schema'

const settings: IAppSettings = {
  sourcePorts: [],
  theme: 'dark',
  databaseLinkPresets: [],
  selectedPresetIndex: 0,
  registryLookupEnabled: true,
  registryUuid: 'saved-registry-uuid'
}
const metadata = { hash: 'mod-hash', suggested_name: 'Example mod', url: 'https://example.com/mod' }
const registry = 'https://registry.example'

describe('Registry submission consent', () => {
  const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }))

  beforeEach(() => {
    fetchMock.mockClear()
    vi.stubGlobal('fetch', fetchMock)
    vi.spyOn(api, 'getSettings').mockResolvedValue({ ...settings })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('does not send metadata after opting out with a retained UUID', async () => {
    vi.mocked(api.getSettings).mockResolvedValue({ ...settings, registryLookupEnabled: false })
    await api.submitToPending(metadata, registry)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('treats an absent lookup preference as disabled', async () => {
    vi.mocked(api.getSettings).mockResolvedValue({ ...settings, registryLookupEnabled: undefined })
    await api.submitToPending(metadata, registry)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('requires a saved UUID as well as enabled consent', async () => {
    vi.mocked(api.getSettings).mockResolvedValue({ ...settings, registryUuid: undefined })
    await api.submitToPending(metadata, registry)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('submits metadata when the current saved preference permits it', async () => {
    await api.submitToPending(metadata, registry)
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`${registry}/mod/pending`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-UAC-UUID': 'saved-registry-uuid' },
      body: JSON.stringify(metadata)
    })
  })

  it('rechecks consent for each submission rather than remembering opt-in', async () => {
    await api.submitToPending(metadata, registry)
    vi.mocked(api.getSettings).mockResolvedValue({ ...settings, registryLookupEnabled: false })
    await api.submitToPending(metadata, registry)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('does not send metadata when saved settings cannot be read', async () => {
    vi.mocked(api.getSettings).mockRejectedValue(new Error('Settings unavailable'))
    await expect(api.submitToPending(metadata, registry)).resolves.toBeUndefined()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
