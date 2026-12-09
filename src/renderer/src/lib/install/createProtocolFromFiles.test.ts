import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api'
import { toast } from '@/hooks/use-toast'
import { queryClient } from '@/lib/queryClient'
import { setPendingProtocolFiles } from './pendingProtocolFiles'
import { createProtocolFromFiles } from './createProtocolFromFiles'

vi.mock('@/api', () => ({ api: { resolveModFileSelection: vi.fn() } }))
vi.mock('@/hooks/use-toast', () => ({ toast: vi.fn() }))
vi.mock('@/lib/queryClient', () => ({ queryClient: { invalidateQueries: vi.fn() } }))
vi.mock('@/lib/i18n', () => ({
  getTranslate: () => ({ t: (_key: string, value: string) => value })
}))
vi.mock('./pendingProtocolFiles', () => ({ setPendingProtocolFiles: vi.fn() }))

const selection = {
  files: [
    { id: 1, name: 'Dependency' },
    { id: 2, name: 'Imported mod', version: '2.0' }
  ],
  missingFileIds: [],
  missingDependencyHashes: []
}
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('window', { location: { hash: '#/registry' } })
})
afterEach(() => vi.unstubAllGlobals())

describe('createProtocolFromFiles', () => {
  it('resolves saved IDs afresh and navigates from the registry with dependencies and metadata', async () => {
    vi.mocked(api.resolveModFileSelection).mockResolvedValue(selection)
    expect(await createProtocolFromFiles([2])).toBe(true)
    expect(api.resolveModFileSelection).toHaveBeenCalledWith([2])
    expect(setPendingProtocolFiles).toHaveBeenCalledWith(selection)
    expect(window.location.hash).toBe('/install')
  })

  it('keeps the current page and draft intact when a historical file is missing, then allows a retry', async () => {
    vi.mocked(api.resolveModFileSelection).mockRejectedValueOnce(new Error('File no longer exists'))
    expect(await createProtocolFromFiles([2])).toBe(false)
    expect(window.location.hash).toBe('#/registry')
    expect(setPendingProtocolFiles).not.toHaveBeenCalled()
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'destructive' }))
    expect(queryClient.invalidateQueries).toHaveBeenCalled()
    vi.mocked(api.resolveModFileSelection).mockResolvedValueOnce(selection)
    expect(await createProtocolFromFiles([2])).toBe(true)
  })

  it('ignores a second click while resolving a selection', async () => {
    let finish: (value: typeof selection) => void = () => {}
    vi.mocked(api.resolveModFileSelection).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    const first = createProtocolFromFiles([2])
    expect(await createProtocolFromFiles([2])).toBe(false)
    finish(selection)
    expect(await first).toBe(true)
    expect(api.resolveModFileSelection).toHaveBeenCalledOnce()
  })
})
