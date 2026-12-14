import fs from 'fs-extra'
import path from 'path'
import type { IAppSettings } from '@shared/schema'
import { protocolFileSlug } from '@shared/slug'
import { getSettings, resolvePath } from './core'
import { MODS_DIR } from './paths'

const released = new Set<string>()
const claims = new Map<string, Map<string, string>>()
let pending: Promise<unknown> = Promise.resolve()
export function releaseSaveDirectoryDraft(draftId: string): void {
  released.add(draftId)
  claims.delete(draftId)
}

function resolvedSaveDirectory(value: string, root: string): string {
  return path.isAbsolute(value) || value.startsWith('~') || /^[a-z]:[\\/]/i.test(value)
    ? resolvePath(value)
    : path.join(root, value)
}
const pathKey = (value: string): string => path.resolve(value).toLowerCase()

/** Account for actual folders, saved protocols (even before their first launch), and other forms. */
async function usedDirectories(settings: IAppSettings): Promise<Set<string>> {
  const root = resolvePath(settings.savegamesPath || '')
  const used = new Set<string>()
  if (await fs.pathExists(root))
    for (const name of await fs.readdir(root)) used.add(pathKey(path.join(root, name)))
  const protocols = settings.modsDirectory ? resolvePath(settings.modsDirectory) : MODS_DIR
  if (await fs.pathExists(protocols))
    for (const name of await fs.readdir(protocols)) {
      if (!name.endsWith('.json')) continue
      const protocol = await fs.readJSON(path.join(protocols, name))
      if (typeof protocol.saveDirectory === 'string' && protocol.saveDirectory)
        used.add(pathKey(resolvedSaveDirectory(protocol.saveDirectory, root)))
    }
  for (const draft of claims.values())
    for (const directory of draft.values()) used.add(pathKey(directory))
  return used
}

/** Serialized reservation: duplicate forms receive different suggestions without touching the disk. */
export function suggestSaveDirectory(
  title: string,
  draftId?: string,
  settings?: IAppSettings
): Promise<string> {
  const result = pending.then(async () => {
    if (draftId && released.has(draftId)) throw new Error('This protocol draft has been closed.')
    const currentSettings = settings || (await getSettings())
    if (!currentSettings.savegamesPath) return ''
    const root = resolvePath(currentSettings.savegamesPath)
    const slug = protocolFileSlug(title)
    const claimKey = `${pathKey(root)}/${slug}`
    const own = draftId ? claims.get(draftId)?.get(claimKey) : undefined
    if (own) return own
    const used = await usedDirectories(currentSettings)
    let name = slug,
      suffix = 0
    while (used.has(pathKey(path.join(root, name)))) name = `${slug}-${++suffix}`
    const directory = path.join(root, name)
    if (draftId && !released.has(draftId)) {
      const draft = claims.get(draftId) || new Map<string, string>()
      draft.set(claimKey, directory)
      claims.set(draftId, draft)
    }
    return directory
  })
  pending = result.catch(() => {})
  return result
}

/** Only automatically generated paths are changed. An explicitly chosen custom path is preserved. */
export function isGeneratedSaveDirectory(
  title: string,
  directory: string,
  root: string | undefined
): boolean {
  if (!directory || !root) return false
  const relative = path.relative(
    resolvePath(root),
    resolvedSaveDirectory(directory, resolvePath(root))
  )
  const slug = protocolFileSlug(title)
  return relative === slug || new RegExp(`^${slug}-[0-9]+$`).test(relative)
}
