import { getTranslate } from '@/lib/i18n'
import type { ModFileSelectionResult } from '@shared/mod-file-selection'
import type { ToastLike } from './applyModpackImport'

export function notifyMissingSelectionDependencies(
  selection: ModFileSelectionResult,
  toast: ToastLike
): void {
  if (selection.missingDependencyHashes.length === 0) return
  const { t } = getTranslate('desktop')
  toast({
    title: t('install.selection.missingDependenciesTitle', 'Some dependencies are missing'),
    description: t(
      'install.selection.missingDependencies',
      '{count, plural, one {# configured dependency is not in your catalogue. Add it before launching.} other {# configured dependencies are not in your catalogue. Add them before launching.}}',
      { count: selection.missingDependencyHashes.length }
    ),
    variant: 'destructive'
  })
}
