import { EventEmitter } from 'node:events'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const { ipc } = vi.hoisted(() => ({
  ipc: { current: undefined as (EventEmitter & { sendSync: () => boolean }) | undefined }
}))

vi.mock('electron', () => ({
  get ipcRenderer() {
    return ipc.current
  },
  webUtils: {},
  contextBridge: {
    exposeInMainWorld: (name: string, value: unknown) => {
      Object.assign(window, { [name]: value })
    }
  }
}))
vi.mock('@electron-toolkit/preload', () => ({ electronAPI: {} }))

type Subscription = (callback: (data: unknown) => void) => () => void
let api: Record<string, Subscription>

beforeAll(async () => {
  ipc.current = Object.assign(new EventEmitter(), { sendSync: () => false })
  vi.stubGlobal('window', {})
  await import('./index')
  api = (window as unknown as { api: Record<string, Subscription> }).api
})

afterAll(() => vi.unstubAllGlobals())

describe('preload event subscriptions', () => {
  it.each([
    ['onVersionsUpdated', 'doom-versions-updated'],
    ['onGameExited', 'game-exited'],
    ['onGameEventDetected', 'game-event-detected'],
    ['onUpdateStatus', 'update-status'],
    ['onModDownloadStatus', 'mod-download-status']
  ])('%s removes only its own listener across a remount', (method, channel) => {
    const disposed = vi.fn()
    const active = vi.fn()
    const dispose = api[method](disposed)
    const disposeActive = api[method](active)
    const event = { sender: 'private IPC event' }
    const payload = { protocolId: 'test', state: 'completed' }

    ipc.current!.emit(channel, event, payload)
    expect(disposed).toHaveBeenCalledExactlyOnceWith(payload)
    expect(active).toHaveBeenCalledExactlyOnceWith(payload)

    expect(dispose()).toBeUndefined()
    dispose()
    const disposeRemounted = api[method](disposed)
    ipc.current!.emit(channel, event, payload)
    expect(disposed).toHaveBeenCalledTimes(2)
    expect(active).toHaveBeenCalledTimes(2)

    disposeRemounted()
    ipc.current!.emit(channel, event, payload)
    expect(disposed).toHaveBeenCalledTimes(2)
    expect(active).toHaveBeenCalledTimes(3)

    disposeActive()
    expect(ipc.current!.listenerCount(channel)).toBe(0)
  })
})
