import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import express, {
  type Request,
  type Response as ExpressResponse,
  type RequestHandler
} from 'express'
import fs from 'fs-extra'
import os from 'os'
import path from 'path'
import type { Server } from 'http'
import type { IPlayerStats } from '@shared/schema'
import { api } from '@/api'
import { queryClient } from '@/lib/queryClient'
import { dispatchAchievementEvent, recordProtocolSession } from './triggers'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'uac-playtime-'))
const protocolId = 'playtime-fixture'
const configDirectory = path.join(home, '.config', 'uac')
const protocolFile = path.join(configDirectory, 'mods', `${protocolId}.json`)
const playerFile = path.join(configDirectory, 'playerData.json')
const baseStats: IPlayerStats = {
  totalProtocolsCreated: 0,
  totalProtocolsLaunched: 0,
  totalModFilesAdded: 0,
  totalWadsImported: 0,
  totalPlaytimeSeconds: 1200,
  totalCatalogFilesManaged: 0,
  protocolsLaunchedThisSession: 0,
  distinctProtocolsLaunched: [],
  maxModFilesInSingleProtocol: 0,
  totalSourcePortsAdded: 0,
  distinctSourcePortFamilies: [],
  reachedIconOfSin: 0
}
let storage: typeof import('../../../../main/server/storage')
let players: typeof import('../../../../main/server/services/playerService')
let server: Server

beforeAll(async () => {
  vi.stubEnv('HOME', home)
  vi.stubEnv('USERPROFILE', home)
  storage = await import('../../../../main/server/storage')
  players = await import('../../../../main/server/services/playerService')
  const { registerRoutes } = await import('../../../../main/server/routes')
  const app = express()
  const posts = vi.spyOn(app, 'post')
  const gets = vi.spyOn(app, 'get')
  const puts = vi.spyOn(app, 'put')
  server = await registerRoutes(app)

  // Dispatch fetches into the real registered route handlers. This exercises
  // the renderer API, both accounting paths and real disk persistence without
  // opening a port or touching the user's profile.
  const routes = new Map<string, RequestHandler>()
  for (const [method, calls] of [
    ['POST', posts.mock.calls],
    ['GET', gets.mock.calls],
    ['PUT', puts.mock.calls]
  ] as const) {
    for (const [url, handler] of calls) {
      if (typeof url === 'string' && typeof handler === 'function') {
        routes.set(`${method} ${url}`, handler as RequestHandler)
      }
    }
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input)
      const pathname = url.pathname.replace(`/protocols/${protocolId}/`, '/protocols/:id/')
      const handler = routes.get(`${init?.method || 'GET'} ${pathname}`)
      if (!handler) throw new Error(`Unexpected fixture request: ${url.pathname}`)
      const req = {
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
        params: { id: protocolId }
      } as unknown as Request
      let status = 200
      let payload: unknown
      const res = {
        headersSent: false,
        status(code: number) {
          status = code
          return this
        },
        json(body: unknown) {
          payload = body
          return this
        }
      } as unknown as ExpressResponse
      await handler(req, res, (error) => {
        if (error) throw error
      })
      return Response.json(payload, { status })
    })
  )
})

beforeEach(async () => {
  await players.getPlayerData() // Drain any preceding queued writes.
  queryClient.clear()
  await fs.outputJSON(playerFile, { rank: 'cadet', achievements: {}, stats: { ...baseStats } })
  await fs.outputJSON(protocolFile, {
    id: protocolId,
    name: 'Playtime fixture',
    title: 'Playtime fixture',
    playtimeSeconds: 300,
    files: []
  })
})

afterEach(() => vi.restoreAllMocks())

afterAll(async () => {
  storage?.stopWadWatcher()
  server?.close()
  queryClient.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  await fs.remove(home)
})

describe('game exit playtime accounting', () => {
  it('adds one session once to the protocol and once to the overall player total', async () => {
    const result = await recordProtocolSession(protocolId, 60)
    const player = await players.getPlayerData()
    const protocol = await storage.getProtocol(protocolId)

    expect(protocol.playtimeSeconds).toBe(360)
    expect(player.stats.totalPlaytimeSeconds).toBe(1260)
    expect(result.updatedStats.totalPlaytimeSeconds).toBe(1260)
    expect((await fs.readJSON(playerFile)).stats.totalPlaytimeSeconds).toBe(1260)
  })

  it('does not acknowledge the session until both totals are persisted', async () => {
    let release!: () => void
    let started!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const writing = new Promise<void>((resolve) => {
      started = resolve
    })
    const updateStats = players.updatePlayerStats
    vi.spyOn(players, 'updatePlayerStats').mockImplementationOnce(async (delta) => {
      started()
      await gate
      return updateStats(delta)
    })
    const evaluateStats = vi.spyOn(api, 'updatePlayerStats')
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')

    let acknowledged = false
    const recording = recordProtocolSession(protocolId, 60).then(() => {
      acknowledged = true
    })
    try {
      await writing
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(acknowledged).toBe(false)
      expect(evaluateStats).not.toHaveBeenCalled()
      expect(invalidate).not.toHaveBeenCalled()
    } finally {
      release()
      await recording
      await players.getPlayerData()
    }
    expect((await fs.readJSON(playerFile)).stats.totalPlaytimeSeconds).toBe(1260)
    expect(evaluateStats).toHaveBeenCalledExactlyOnceWith({})
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['/api/protocols'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['/api/player-data'] })
  })

  it('rejects a failed playtime request instead of treating its HTTP response as success', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(storage, 'addPlaytime').mockRejectedValueOnce(new Error('Cannot save session'))
    const evaluateStats = vi.spyOn(api, 'updatePlayerStats')
    await expect(recordProtocolSession(protocolId, 60)).rejects.toThrow('Cannot save session')
    expect(evaluateStats).not.toHaveBeenCalled()
    expect((await players.getPlayerData()).stats.totalPlaytimeSeconds).toBe(1200)
  })

  it('does not accumulate playtime when an already-recorded exit is evaluated again', async () => {
    await api.addPlaytime(protocolId, 60)
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await dispatchAchievementEvent({
        type: 'PROTOCOL_EXITED',
        protocolId,
        sessionSeconds: 60
      })
      expect(result.updatedStats.totalPlaytimeSeconds).toBe(1260)
    }
    expect((await players.getPlayerData()).stats.totalPlaytimeSeconds).toBe(1260)
    expect((await storage.getProtocol(protocolId)).playtimeSeconds).toBe(360)
  })

  it('unlocks playtime achievements at the real threshold without counting the session twice', async () => {
    await fs.outputJSON(playerFile, {
      rank: 'cadet',
      achievements: {},
      stats: { ...baseStats, totalPlaytimeSeconds: 35900 }
    })
    const belowThreshold = await recordProtocolSession(protocolId, 60)
    expect(belowThreshold.updatedStats.totalPlaytimeSeconds).toBe(35960)
    expect(belowThreshold.newUnlocks.some((unlock) => unlock.id === 'endless-war')).toBe(false)

    const atThreshold = await recordProtocolSession(protocolId, 40)
    expect(atThreshold.updatedStats.totalPlaytimeSeconds).toBe(36000)
    expect(atThreshold.newUnlocks.map((unlock) => unlock.id)).toContain('endless-war')
    expect((await players.getPlayerData()).achievements['endless-war'].unlocked).toBe(true)

    const alreadyUnlocked = await recordProtocolSession(protocolId, 1)
    expect(alreadyUnlocked.updatedStats.totalPlaytimeSeconds).toBe(36001)
    expect(alreadyUnlocked.newUnlocks.some((unlock) => unlock.id === 'endless-war')).toBe(false)
  })

  it('refreshes partially saved data without evaluating achievements after a player write fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(players, 'updatePlayerStats').mockRejectedValueOnce(
      new Error('Player data unavailable')
    )
    const evaluateStats = vi.spyOn(api, 'updatePlayerStats')
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')

    await expect(recordProtocolSession(protocolId, 60)).rejects.toThrow('Player data unavailable')
    expect(evaluateStats).not.toHaveBeenCalled()
    expect((await storage.getProtocol(protocolId)).playtimeSeconds).toBe(360)
    expect((await players.getPlayerData()).stats.totalPlaytimeSeconds).toBe(1200)
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['/api/protocols'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['/api/player-data'] })
  })
})
