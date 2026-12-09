import { z } from 'zod'
import { modFileSelectionSchema } from './mod-file-selection'

export const modFileDeletionSchema = modFileSelectionSchema.extend({
  deleteFile: z.boolean().default(false)
})
