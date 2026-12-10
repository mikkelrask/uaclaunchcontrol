import { z } from 'zod'
import type { UacModpackImport } from './types'

export const PROTOCOL_EXTENSION = '.uac-protocol'
export const PROTOCOL_VERSION = '1.3'

export function isProtocolFileName(name: string): boolean {
  return /\.(uac-protocol|json)$/i.test(name)
}

const family = z.enum(['uzdoom', 'gzdoom', 'zdoom', 'zandronum', 'lzdoom', 'helion', 'other'])
const documentSchema = z.object({
  format: z.literal('uac-modpack'),
  version: z.string().regex(/^1(?:\.\d+){0,2}$/),
  game: z.object({
    title: z.string(),
    description: z.string().optional(),
    doomVersionSlug: z.string(),
    sourcePort: z.string().optional(),
    sourcePortFamily: family.optional(),
    sourcePortVersion: z.string().optional(),
    launchParameters: z.string().optional(),
    protocolConfig: z
      .object({
        configFile: z.string(),
        templateHash: z.string().optional(),
        sourcePortFamily: family.optional()
      })
      .optional(),
    screenshotPath: z.string().optional(),
    screenshot: z
      .object({ fileName: z.string(), mimeType: z.string(), data: z.string() })
      .optional()
  }),
  files: z.array(
    z.object({
      name: z.string(),
      hashValue: z.string().optional(),
      url: z.string().optional(),
      configHash: z.string().optional()
    })
  ),
  configs: z
    .record(
      z.string().regex(/^[\w-]+$/),
      z.object({
        content: z.string(),
        fileName: z.string().optional(),
        name: z.string().optional(),
        sourcePortFamily: family.optional()
      })
    )
    .optional()
})

/** Both file extensions and registry handoffs carry the same versioned JSON document. */
export function parseProtocolDocument(text: string): UacModpackImport {
  const parsed: unknown = JSON.parse(text)
  const result = documentSchema.safeParse(parsed)
  if (!result.success)
    throw new Error(
      'This is not a supported UAC protocol document. Use a .uac-protocol or legacy .json export from UAC Launch Control.'
    )
  return result.data
}
