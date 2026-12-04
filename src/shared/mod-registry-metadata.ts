import type { IModFile, RegistryFileMetadata, RegistryFileProvenance } from './schema'

type Field = keyof RegistryFileMetadata
const FIELDS: Field[] = ['name', 'version', 'category', 'url', 'sidecarOnly', 'loadOrder']

function comparable(file: RegistryFileMetadata, field: Field): unknown {
  if (field === 'loadOrder')
    return Object.entries(file.loadOrder || {}).sort(([a], [b]) => a.localeCompare(b))
  if (field === 'sidecarOnly') return file.sidecarOnly || false
  return file[field] || ''
}
function equal(a: RegistryFileMetadata, b: RegistryFileMetadata, field: Field): boolean {
  return JSON.stringify(comparable(a, field)) === JSON.stringify(comparable(b, field))
}
function isDefault(file: IModFile, field: Field): boolean {
  if (field === 'name') return !file.name || file.name === file.fileName?.replace(/\.[^.]+$/, '')
  if (field === 'loadOrder') {
    const entries = Object.entries(file.loadOrder || {})
    return (
      entries.length === 0 ||
      (entries.length === 1 && entries[0][0] === file.hashValue && entries[0][1] === 1)
    )
  }
  return !file[field]
}
function assign<K extends Field>(
  target: RegistryFileMetadata,
  field: K,
  value: RegistryFileMetadata[K]
): void {
  target[field] = value
}

/** Remember actual edits, including clearing a registry value or unchecking a flag. */
export function recordRegistryEdits(
  current: IModFile,
  updates: Partial<IModFile>
): RegistryFileProvenance | undefined {
  if (!current.storage && !current.registryMetadata) return undefined
  const overrides = new Set(current.registryMetadata?.overrides || [])
  for (const field of FIELDS) {
    if (Object.hasOwn(updates, field) && !equal(current, updates, field)) overrides.add(field)
  }
  if (!current.registryMetadata && overrides.size === 0) return undefined
  return { values: { ...current.registryMetadata?.values }, overrides: [...overrides] }
}

/** Refresh only fields still owned by the registry; older custom metadata is kept. */
export function applyRegistryMetadata(file: IModFile, incoming: RegistryFileMetadata): IModFile {
  const values = { ...file.registryMetadata?.values }
  const overrides = new Set(file.registryMetadata?.overrides || [])
  const result = { ...file }
  for (const field of FIELDS) {
    if (incoming[field] === undefined || overrides.has(field)) continue
    if (Object.hasOwn(values, field) ? !equal(file, values, field) : !isDefault(file, field)) {
      overrides.add(field)
      continue
    }
    assign(result, field, incoming[field])
    assign(values, field, incoming[field])
  }
  result.registryMetadata = { values, overrides: [...overrides] }
  return result
}
