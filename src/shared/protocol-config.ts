import { z } from 'zod'
import type { IModFile, ModConfigTemplate, SourcePortFamily } from './schema'

export const configChoiceSchema = z.object({
  kind: z.enum(['auto', 'keep', 'shared', 'current', 'fresh', 'template']),
  templateHash: z.string().optional(),
  sourceName: z.string().optional(),
  sourcePortFamily: z.string().optional()
})
export type ConfigChoice = z.infer<typeof configChoiceSchema>
export interface ConfigCandidate extends ModConfigTemplate {
  suppliedBy: string[]
}

/** Templates are suggestions. Load order never decides which settings win. */
export function configCandidates(
  files: Pick<IModFile, 'name' | 'fileName' | 'configTemplate'>[],
  extra: ModConfigTemplate[] = []
): ConfigCandidate[] {
  const candidates = new Map<string, ConfigCandidate>()
  for (const { template, supplier } of [
    ...extra.map((template) => ({ template, supplier: template.name || 'Imported modpack' })),
    ...files
      .filter((f) => f.configTemplate)
      .map((f) => ({
        template: f.configTemplate!,
        supplier: f.name || f.fileName || 'Mod'
      }))
  ]) {
    const existing = candidates.get(template.md5Hash)
    if (existing) {
      if (!existing.suppliedBy.includes(supplier)) existing.suppliedBy.push(supplier)
    } else candidates.set(template.md5Hash, { ...template, suppliedBy: [supplier] })
  }
  return [...candidates.values()]
}

export function resolveConfigChoice(
  choice: ConfigChoice,
  candidates: ConfigCandidate[],
  family?: SourcePortFamily
): ConfigChoice {
  const compatible = candidates.filter((c) => !c.sourcePortFamily || c.sourcePortFamily === family)
  if (choice.kind === 'auto') {
    if (compatible.length > 1)
      throw new Error(
        'Several configuration templates are available. Choose one, or choose another starting configuration.'
      )
    if (compatible.length === 0) return { kind: 'current' }
    const template = compatible[0]
    return {
      kind: 'template',
      templateHash: template.md5Hash,
      sourceName: template.name || template.originalFileName || template.suppliedBy.join(', '),
      sourcePortFamily: template.sourcePortFamily
    }
  }
  if (choice.kind === 'template') {
    const template = candidates.find((c) => c.md5Hash === choice.templateHash)
    if (!template)
      throw new Error(
        'The selected configuration template is no longer available. Choose another configuration.'
      )
    if (template.sourcePortFamily && template.sourcePortFamily !== family)
      throw new Error(
        'This template is intended for a different source port. Choose a matching template or import a compatible config.'
      )
  }
  return choice
}
