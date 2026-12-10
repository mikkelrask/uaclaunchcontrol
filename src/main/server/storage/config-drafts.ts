import fs from 'fs-extra'
import path from 'path'
import { z } from 'zod'
import { CFGS_DIR, MODS_DIR, MOD_FILE_CATALOG, SETTINGS_FILE } from './paths'
import { storedConfigPath } from './config-file-path'
import { resolvePath } from './core'
import { isConfigInUse, onConfigIdle } from '../services/configSessions'
import { createLogger } from '@shared/logger'
import { protocolFileSlug } from '@shared/slug'
import { releaseSaveDirectoryDraft } from './protocol-names'

const log = createLogger('config-drafts')
const manifestPath = path.join(CFGS_DIR, '.draft-configs.json')
const schema = z.object({
  version: z.literal(1),
  drafts: z.record(z.string(), z.object({ files: z.array(z.string()), released: z.boolean() }))
})
type Manifest = z.infer<typeof schema>
let pending: Promise<unknown> = Promise.resolve()
const released = new Set<string>()

/** Config creation, reference saves and collection share this queue to avoid save/delete races. */
export function withConfigReferences<T>(operation: () => Promise<T>): Promise<T> {
  const result = pending.then(operation)
  pending = result.catch(() => {})
  return result
}
async function readManifest(): Promise<Manifest> {
  if (!(await fs.pathExists(manifestPath))) return { version: 1, drafts: {} }
  const manifest = schema.parse(await fs.readJSON(manifestPath))
  for (const draft of Object.values(manifest.drafts))
    for (const name of draft.files) storedConfigPath(name)
  return manifest
}
async function writeManifest(manifest: Manifest): Promise<void> {
  await fs.ensureDir(CFGS_DIR)
  await fs.writeJSON(`${manifestPath}.tmp`, manifest)
  await fs.rename(`${manifestPath}.tmp`, manifestPath)
}
function validateDraftId(id: string): void {
  if (!/^[\w-]{1,128}$/.test(id)) throw new Error('Invalid config draft ID')
}

/** Only newly-created draft assets are collectable. Existing files are never adopted or swept. */
export function writeDraftConfig<T>(
  fileName: string,
  draftId: string | undefined,
  write: () => Promise<T>
): Promise<T> {
  return withConfigReferences(() => writeTrackedConfig(fileName, draftId, write))
}

async function writeTrackedConfig<T>(
  fileName: string,
  draftId: string | undefined,
  write: () => Promise<T>
): Promise<T> {
  if (draftId) validateDraftId(draftId)
  const manifest = await readManifest()
  const file = storedConfigPath(fileName)
  const existed = await fs.pathExists(file)
  const tracked = Object.values(manifest.drafts).some((draft) => draft.files.includes(fileName))
  const result = await write()
  if (draftId && (!existed || tracked)) {
    const draft = (manifest.drafts[draftId] ||= { files: [], released: released.has(draftId) })
    if (!draft.files.includes(fileName)) draft.files.push(fileName)
    await writeManifest(manifest)
    if (draft.released) await collect(manifest)
  } else if (!draftId && tracked) {
    // A catalogue upload makes the template permanent even if another form imported it first.
    for (const draft of Object.values(manifest.drafts))
      draft.files = draft.files.filter((name) => name !== fileName)
    await writeManifest(manifest)
  }
  return result
}

export function createDraftConfig(
  title: string,
  ext: string,
  draftId: string | undefined,
  write: (file: string) => Promise<void>
): Promise<string> {
  return withConfigReferences(async () => {
    await fs.ensureDir(CFGS_DIR)
    const slug = protocolFileSlug(title)
    const taken = new Set(
      (await fs.readdir(CFGS_DIR)).map((name) => path.parse(name).name.toLowerCase())
    )
    for (const ref of await references()) {
      if (/\.(ini|cfg|conf|json)$/i.test(ref)) taken.add(path.parse(ref).name.toLowerCase())
    }
    let name = slug,
      suffix = 0
    while (taken.has(name)) name = `${slug}-${++suffix}`
    const fileName = `${name}${ext}`
    await writeTrackedConfig(fileName, draftId, () => write(storedConfigPath(fileName)))
    return fileName
  })
}

/** Read owning files directly. A parse/read failure aborts collection rather than hiding references. */
async function references(): Promise<Set<string>> {
  const refs = new Set<string>()
  const visit = (value: unknown): void => {
    if (typeof value === 'string') {
      refs.add(value)
      refs.add(value.split(/[\\/]/).pop() || value)
    } else if (Array.isArray(value)) value.forEach(visit)
    else if (value && typeof value === 'object') Object.values(value).forEach(visit)
  }
  const settings = (await fs.pathExists(SETTINGS_FILE)) ? await fs.readJSON(SETTINGS_FILE) : {}
  if (!settings || typeof settings !== 'object' || Array.isArray(settings))
    throw new Error('Unreadable settings; config cleanup deferred')
  if (settings.modsDirectory !== undefined && typeof settings.modsDirectory !== 'string')
    throw new Error('Invalid protocol location; config cleanup deferred')
  const roots = new Set([
    MODS_DIR,
    settings.modsDirectory ? resolvePath(settings.modsDirectory) : MODS_DIR
  ])
  for (const root of roots) {
    if (!(await fs.pathExists(root))) continue
    for (const name of await fs.readdir(root)) {
      if (!name.endsWith('.json')) continue
      const protocol = await fs.readJSON(path.join(root, name))
      if (!protocol || typeof protocol !== 'object' || Array.isArray(protocol))
        throw new Error('Unreadable protocol; config cleanup deferred')
      visit(protocol)
    }
  }
  if (await fs.pathExists(MOD_FILE_CATALOG)) {
    const catalog = await fs.readJSON(MOD_FILE_CATALOG)
    if (!Array.isArray(catalog)) throw new Error('Unreadable catalogue; config cleanup deferred')
    visit(catalog)
  }
  return refs
}
async function collect(manifest: Manifest): Promise<{ removed: number; deferred: number }> {
  const candidates = new Set(
    Object.values(manifest.drafts)
      .filter((draft) => draft.released)
      .flatMap((draft) => draft.files)
  )
  if (!candidates.size) return { removed: 0, deferred: 0 }
  const refs = await references()
  let removed = 0,
    deferred = 0
  for (const name of candidates) {
    const owners = Object.values(manifest.drafts).filter((draft) => draft.files.includes(name))
    if (refs.has(name) || refs.has(path.parse(name).name)) {
      // Saved protocols/history or catalogue templates now own this asset permanently.
      for (const draft of owners) draft.files = draft.files.filter((file) => file !== name)
      continue
    }
    if (owners.some((draft) => !draft.released) || isConfigInUse(storedConfigPath(name))) {
      deferred++
      continue
    }
    try {
      await fs.unlink(storedConfigPath(name))
      removed++
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        deferred++
        continue
      }
    }
    for (const draft of owners) draft.files = draft.files.filter((file) => file !== name)
  }
  for (const [id, draft] of Object.entries(manifest.drafts))
    if (draft.released && !draft.files.length) delete manifest.drafts[id]
  await writeManifest(manifest)
  return { removed, deferred }
}
export function releaseConfigDraft(draftId: string) {
  validateDraftId(draftId)
  released.add(draftId)
  return withConfigReferences(async () => {
    releaseSaveDirectoryDraft(draftId)
    const manifest = await readManifest()
    if (manifest.drafts[draftId]) manifest.drafts[draftId].released = true
    await writeManifest(manifest)
    return collect(manifest)
  })
}
export function recoverConfigDrafts(): Promise<void> {
  return withConfigReferences(async () => {
    const manifest = await readManifest()
    for (const [id, draft] of Object.entries(manifest.drafts)) {
      released.add(id)
      draft.released = true
    }
    await writeManifest(manifest)
    await collect(manifest)
  })
}
onConfigIdle(() => {
  void withConfigReferences(async () => collect(await readManifest())).catch((error) =>
    log.warn('Config cleanup deferred:', error)
  )
})
