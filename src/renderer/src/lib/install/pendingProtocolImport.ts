// Registry installs and local clones share the same import path as a JSON drop.
// Keep the document alive across navigation to the install form.
import type { UacModpackImport } from './types'

interface PendingProtocolImport {
  document: UacModpackImport
  source: 'registry' | 'clone'
}

let pending: PendingProtocolImport | null = null

export function setPendingProtocolImport(
  data: UacModpackImport | null,
  source: PendingProtocolImport['source'] = 'registry'
): void {
  pending = data ? { document: data, source } : null
}

/** Returns the stashed import and clears it — safe to call repeatedly. */
export function consumePendingProtocolImport(): PendingProtocolImport | null {
  const data = pending
  pending = null
  return data
}
