import type { Request, Response, RequestHandler } from 'express'

import { createLogger } from '@shared/logger'

const log = createLogger('wrapRoute')
/** Wraps an async route handler so thrown errors are caught, logged, and returned as 500. */
export function wrapRoute(
  handler: (req: Request, res: Response) => Promise<unknown>,
  label: string
): RequestHandler {
  return async (req, res, next) => {
    try {
      await handler(req, res)
    } catch (error: unknown) {
      log.error(`[${label}]`, error)
      if (res.headersSent) {
        next(error)
        return
      }
      const msg = error instanceof Error ? error.message : 'Internal server error'
      res.status(500).json({ message: msg })
    }
  }
}
