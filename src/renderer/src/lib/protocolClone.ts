import type { IProtocol } from '@shared/schema'
import {
  buildProtocolExport,
  type ProtocolExportSource,
  type ProtocolExportAssets
} from './protocolExport'

/** Use the first free suffix; recognise numbered copies when their base still exists. */
export function suggestCloneTitle(
  title: string,
  protocols: Pick<IProtocol, 'title' | 'name'>[]
): string {
  const used = new Set(protocols.map((p) => (p.title || p.name).trim().toLowerCase()))
  const original = title.trim() || 'Protocol'
  const withoutSuffix = original.replace(/ \([1-9]\d*\)$/, '')
  // Preserve intentional titles such as "Doom (1993)" without a matching base.
  const base = used.has(withoutSuffix.toLowerCase()) ? withoutSuffix : original
  let suffix = 1
  while (used.has(`${base} (${suffix})`.toLowerCase())) suffix++
  return `${base} (${suffix})`
}

/** Follow export/import semantics: snapshot current settings and start a fresh protocol. */
export async function buildProtocolClone(
  source: ProtocolExportSource,
  assets: ProtocolExportAssets,
  protocols: Pick<IProtocol, 'title' | 'name'>[]
) {
  const title = suggestCloneTitle(source.protocol.title || source.protocol.name, protocols)
  const { document } = await buildProtocolExport(
    { ...source, protocol: { ...source.protocol, title } },
    assets
  )
  return document
}
