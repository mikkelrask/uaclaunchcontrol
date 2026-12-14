import type { Request, Response } from 'express'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { wrapRoute } from './wrapRoute'

afterEach(() => vi.restoreAllMocks())

function response(headersSent = false): Response {
  return {
    headersSent,
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis()
  } as unknown as Response
}

describe('wrapRoute', () => {
  it('passes successful responses through unchanged', async () => {
    const res = response()
    const next = vi.fn()
    await wrapRoute(async (_req, reply) => reply.json({ ok: true }), 'test')(
      {} as Request,
      res,
      next
    )
    expect(res.json).toHaveBeenCalledWith({ ok: true })
    expect(res.status).not.toHaveBeenCalled()
    expect(next).not.toHaveBeenCalled()
  })

  it.each([new Error('Disk unavailable'), 'unexpected failure'])(
    'reports rejected handlers without an unhandled rejection: %s',
    async (error) => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const res = response()
      const next = vi.fn()
      await wrapRoute(async () => {
        throw error
      }, 'test')({} as Request, res, next)
      expect(res.status).toHaveBeenCalledWith(500)
      expect(res.json).toHaveBeenCalledWith({
        message: error instanceof Error ? error.message : 'Internal server error'
      })
      expect(next).not.toHaveBeenCalled()
    }
  )

  it('delegates errors after a response starts instead of sending a second response', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const error = new Error('Stream closed')
    const res = response(true)
    const next = vi.fn()
    await wrapRoute(async () => {
      throw error
    }, 'test')({} as Request, res, next)
    expect(next).toHaveBeenCalledWith(error)
    expect(res.status).not.toHaveBeenCalled()
    expect(res.json).not.toHaveBeenCalled()
  })
})
