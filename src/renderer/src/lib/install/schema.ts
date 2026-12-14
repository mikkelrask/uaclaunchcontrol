import { getTranslate } from '@/lib/i18n'

import { z } from 'zod'
import { configChoiceSchema } from '@shared/protocol-config'

const { t } = getTranslate('desktop')

export const formSchema = z.object({
  title: z.string().min(1, { error: () => t('install.validation.title', 'Title is required') }),
  description: z.string().optional(),
  doomVersionId: z
    .string()
    .min(1, { error: () => t('install.validation.baseGame', 'Base game is required') }),
  sourcePortNotice: z.string().optional(),
  sourcePortId: z
    .string()
    .min(1, { error: () => t('install.validation.sourcePort', 'Source port is required') }),
  saveDirectory: z.string().optional(),
  screenshotPath: z.string().optional(),
  launchParameters: z.string().optional(),
  configChoice: configChoiceSchema.optional(),
  includedConfig: z
    .object({
      hash: z.string(),
      name: z.string(),
      sourcePortFamily: z.string().optional(),
      sourcePortVersion: z.string().optional()
    })
    .optional(),
  configTemplates: z
    .array(
      z.object({
        configFile: z.string(),
        md5Hash: z.string(),
        name: z.string().optional(),
        originalFileName: z.string().optional(),
        sourcePortFamily: z
          .enum(['uzdoom', 'gzdoom', 'zdoom', 'zandronum', 'lzdoom', 'helion', 'other'])
          .optional()
      })
    )
    .optional()
})
