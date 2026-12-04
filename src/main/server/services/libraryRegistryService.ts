import { z } from 'zod'
import type { IAppSettings, LibraryRegistryProgress, RegistryFileMetadata } from '@shared/schema'
import { REGISTRY_API_URL } from '@shared/registry-config'
import { CATEGORIES } from '@shared/categories'

const registryResponse = z.object({
  family_name: z.string().min(1),
  display_name: z.string().nullish(),
  version: z.string().nullish(),
  category: z.enum(CATEGORIES).nullish(),
  is_sidecar: z.union([z.literal(0), z.literal(1)]).optional(),
  load_order: z.record(z.string(), z.number()).optional(),
  urls: z.array(z.object({ url: z.string().url(), domain: z.string().optional() })).optional()
})

function metadata(
  hash: string,
  value: z.infer<typeof registryResponse>,
  settings: IAppSettings
): RegistryFileMetadata {
  const urls = (value.urls || []).filter((entry) => /^https?:\/\//i.test(entry.url))
  let preferredDomain = ''
  try {
    const preset = settings.databaseLinkPresets?.[settings.selectedPresetIndex ?? 0]
    if (preset) preferredDomain = new URL(preset.url).hostname.replace(/^www\./, '')
  } catch {
    /* Fall back to the first URL. */
  }
  const preferred =
    urls.find((entry) => new URL(entry.url).hostname.replace(/^www\./, '') === preferredDomain) ||
    urls[0]
  return {
    name:
      value.display_name && value.display_name !== value.family_name
        ? `${value.family_name} (${value.display_name})`
        : value.family_name,
    ...(value.version ? { version: value.version } : {}),
    ...(value.category ? { category: value.category } : {}),
    ...(preferred ? { url: preferred.url } : {}),
    ...(value.is_sidecar !== undefined ? { sidecarOnly: value.is_sidecar === 1 } : {}),
    ...(value.load_order ? { loadOrder: { [hash]: 1, ...value.load_order } } : {})
  }
}

/** Exact-hash, bounded best-effort lookups. A miss is distinct from an outage;
 * neither becomes a permanent negative cache entry. */
export async function lookupLibraryRegistry(
  hashes: string[],
  settings: IAppSettings,
  signal?: AbortSignal,
  progress?: LibraryRegistryProgress
): Promise<Map<string, RegistryFileMetadata>> {
  const found = new Map<string, RegistryFileMetadata>()
  if (!settings.registryLookupEnabled) return found
  const queue = [...new Set(hashes)]
  let next = 0
  let unavailable = false
  if (progress) progress.total = queue.length
  const worker = async (): Promise<void> => {
    while (next < queue.length && !unavailable) {
      signal?.throwIfAborted()
      const hash = queue[next++]
      try {
        const timeout = AbortSignal.timeout(5000)
        const response = await fetch(`${REGISTRY_API_URL}/mod/${encodeURIComponent(hash)}`, {
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout
        })
        if (response.status === 404) continue
        if (!response.ok) throw new Error(`Registry HTTP ${response.status}`)
        const value = registryResponse.parse(await response.json())
        found.set(hash, metadata(hash, value, settings))
        if (progress) progress.matched++
      } catch {
        signal?.throwIfAborted()
        // Stop scheduling more requests when the registry is unavailable.
        unavailable = true
        if (progress) progress.unavailable = true
      } finally {
        if (progress) progress.processed++
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker))
  signal?.throwIfAborted()
  return found
}
