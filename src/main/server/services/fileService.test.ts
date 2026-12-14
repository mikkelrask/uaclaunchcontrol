import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { spawn, write, end, send } = vi.hoisted(() => ({
  spawn: vi.fn(),
  write: vi.fn(),
  end: vi.fn(),
  send: vi.fn()
}))

vi.mock('child_process', () => ({ spawn }))
vi.mock('fs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('fs')>()),
  createWriteStream: () => ({ write, end })
}))
vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [{ webContents: { send } }] }
}))
vi.mock('../storage', () => ({ logFilePathFor: () => '/logs/protocol.log' }))
vi.mock('@shared/logger', () => ({
  createLogger: () => ({ error: vi.fn() })
}))

import { FileService } from './fileService'

class GameProcess extends EventEmitter {
  stdout = new PassThrough()
  stderr = new PassThrough()
  unref = vi.fn()
}

describe('protocol run output', () => {
  let proc: GameProcess

  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    proc = new GameProcess()
    spawn.mockReturnValue(proc)
  })

  afterEach(() => vi.useRealTimers())

  async function finishRun(): Promise<void> {
    proc.emit('exit', 1)
    proc.stdout.end()
    proc.stderr.end()
    proc.emit('close', 1)
  }

  function capturedTail(): string[] {
    return send.mock.calls.find(([event]) => event === 'game-exited')?.[1].logTail
  }

  function savedLog(): string {
    return write.mock.calls.map(([chunk]) => chunk.toString()).join('')
  }

  it('strips terminal formatting from the crash snapshot and saved log', async () => {
    const launch = new FileService().launchGame('/ports/gzdoom', [], 'protocol')
    proc.stdout.write('\x1b[48;2;170;0;0mDOOM II\x1b[0m\r\n')
    proc.stderr.write("Unknown object class 'x5_SpawnPoint' in savegame\n")
    proc.stderr.write('Failed to load savegame\n')
    proc.stderr.write('  what():  VM execution aborted: tried to read from address zero.')
    await finishRun()
    await expect(launch).resolves.toBe(false)

    const lines = [
      'DOOM II',
      "Unknown object class 'x5_SpawnPoint' in savegame",
      'Failed to load savegame',
      '  what():  VM execution aborted: tried to read from address zero.'
    ]
    expect(capturedTail()).toEqual(lines)
    expect(savedLog()).toBe(lines.join('\n') + '\n')
  })

  it('keeps split escape sequences and UTF-8 characters intact across chunks', async () => {
    const launch = new FileService().launchGame('/ports/gzdoom', [], 'protocol')
    const banner = Buffer.from('\x1b[38;2;255;255;85m▀ DOOM II\x1b[0m\n')
    for (const byte of banner) proc.stdout.write(Buffer.from([byte]))
    await finishRun()
    await launch

    expect(capturedTail()).toEqual(['▀ DOOM II'])
    expect(savedLog()).toBe('▀ DOOM II\n')
  })

  it('does not splice an unfinished stdout colour code into a stderr error', async () => {
    const launch = new FileService().launchGame('/ports/gzdoom', [], 'protocol')
    proc.stdout.write('\x1b[48;2')
    proc.stderr.write("terminate called after throwing an instance of 'CVMAbortException'\n")
    await finishRun()
    await launch

    expect(capturedTail()).toEqual([
      "terminate called after throwing an instance of 'CVMAbortException'"
    ])
    expect(savedLog()).toBe(capturedTail().join('\n') + '\n')
  })

  it('captures output drained after process exit before publishing the snapshot', async () => {
    const launch = new FileService().launchGame('/ports/gzdoom', [], 'protocol')
    proc.emit('exit', 1)
    expect(send.mock.calls.filter(([event]) => event === 'game-exited')).toHaveLength(0)
    proc.stderr.write('\x1b[31mFailed to load savegame\x1b[0m\n')
    proc.stdout.end()
    proc.stderr.end()
    proc.emit('close', 1)
    await launch

    expect(capturedTail()).toEqual(['Failed to load savegame'])
    expect(end).toHaveBeenCalledOnce()
  })

  it('matches gameplay events after removing colour codes', async () => {
    const launch = new FileService().launchGame('/ports/gzdoom', [], 'protocol')
    proc.stdout.write('\x1b[32mMAP\x1b[0m30 - Icon of Sin\n')
    await finishRun()
    await launch

    expect(send).toHaveBeenCalledWith('game-event-detected', {
      protocolId: 'protocol',
      type: 'MAP_REACHED',
      mapName: 'MAP30'
    })
  })

  it('bounds the crash snapshot while retaining the full plain-text log', async () => {
    const launch = new FileService().launchGame('/ports/gzdoom', [], 'protocol')
    const lines = Array.from({ length: 70 }, (_, i) => `Diagnostic ${i}`)
    proc.stderr.write(lines.map((line) => `\x1b[31m${line}\x1b[0m\n`).join(''))
    await finishRun()
    await launch

    expect(capturedTail()).toEqual(lines.slice(-60))
    expect(savedLog()).toBe(lines.join('\n') + '\n')
  })
})
