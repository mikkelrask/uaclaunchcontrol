import path from 'path'
import fs from 'fs'
import { createHash } from 'crypto'

const idle = new Set<() => void>()
export function onConfigIdle(callback: () => void): void {
  idle.add(callback)
}
const sessions = new Map<string, Set<symbol>>()
const keyFor = (file: string): string =>
  process.platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file)

/** Track the actual config argument, including unsaved Test launches and concurrent sessions. */
export function trackConfigSession(
  args: string[],
  process: { pid?: number; once: (event: 'close' | 'error', listener: () => void) => unknown }
): void {
  const index = args.findIndex((arg) => arg.toLowerCase() === '-config')
  if (index < 0 || !args[index + 1]) return
  const key = keyFor(args[index + 1])
  const marker = process.pid
    ? path.join(
        path.dirname(key),
        `.uac-config-use-${process.pid}-${createHash('sha256').update(key).digest('hex').slice(0, 16)}.json`
      )
    : undefined
  if (marker) {
    try {
      fs.writeFileSync(marker, JSON.stringify({ file: key, pid: process.pid }))
    } catch {
      /* The in-process lock still protects the running session. */
    }
  }
  const token = Symbol()
  const users = sessions.get(key) || new Set<symbol>()
  users.add(token)
  sessions.set(key, users)
  const release = (): void => {
    if (!users.delete(token)) return
    if (marker) {
      try {
        fs.unlinkSync(marker)
      } catch {
        /* Stale markers are checked on recovery. */
      }
    }
    if (!users.size && sessions.get(key) === users) {
      sessions.delete(key)
      for (const callback of idle) callback()
    }
  }
  process.once('close', release)
  process.once('error', release)
}

export function isConfigInUse(file: string): boolean {
  const key = keyFor(file)
  if (sessions.get(key)?.size) return true
  // Detached games may outlive the app. A persisted PID marker protects drafts after restart.
  let names: string[]
  try {
    names = fs.readdirSync(path.dirname(key))
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ENOENT'
  }
  for (const name of names.filter(
    (name) => name.startsWith('.uac-config-use-') && name.endsWith('.json')
  )) {
    try {
      const marker = JSON.parse(fs.readFileSync(path.join(path.dirname(key), name), 'utf8'))
      if (!Number.isInteger(marker.pid) || marker.pid <= 0 || typeof marker.file !== 'string')
        return true
      if (keyFor(marker.file) !== key) continue
      try {
        globalThis.process.kill(marker.pid, 0)
        return true
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') return true
        fs.unlinkSync(path.join(path.dirname(key), name))
      }
    } catch {
      return true
    }
  }
  return false
}
