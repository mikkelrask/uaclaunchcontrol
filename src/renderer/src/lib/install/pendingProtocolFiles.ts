import type { ModFileSelectionResult } from '@shared/mod-file-selection'

export const PROTOCOL_FILES_PREFILL_EVENT = 'uac:prefill-protocol-files'

let pending: ModFileSelectionResult | null = null

/**
 * Stage a resolved catalogue selection before navigating to /install.
 * The event also reaches InstallPage when its Mod Files tab is already open,
 * in which case navigating to the same route would not remount the form.
 */
export function setPendingProtocolFiles(selection: ModFileSelectionResult | null): void {
  pending = selection
    ? {
        ...selection,
        files: selection.files.map((file) => ({ ...file })),
        missingFileIds: [...selection.missingFileIds],
        missingDependencyHashes: [...selection.missingDependencyHashes]
      }
    : null
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(PROTOCOL_FILES_PREFILL_EVENT))
  }
}

/** Consume once, just like the registry protocol-import handoff. */
export function consumePendingProtocolFiles(): ModFileSelectionResult | null {
  const selection = pending
  pending = null
  return selection
}
