import type { IModFile } from '@shared/schema'
import { useTranslate } from '@tolgee/react'
import { Link2 } from 'lucide-react'

export function LinkedFileBadge({ file }: { file: IModFile }): React.ReactElement | null {
  const { t } = useTranslate('desktop')
  if (!file.storage) return null
  const status =
    file.availability === 'available'
      ? t('libraries.status.linked', 'Linked')
      : file.availability === 'changed'
        ? t('libraries.status.changed', 'Changed file')
        : file.availability === 'offline'
          ? t('libraries.status.offline', 'Library offline')
          : t('libraries.status.missing', 'Missing file')
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 text-xs ${file.availability === 'available' ? 'text-app-muted' : 'text-amber-500'}`}
      title={`${file.libraryName || ''}: ${file.storage.relativePath}`}
    >
      <Link2 className="h-3 w-3" aria-hidden="true" />
      {status}
    </span>
  )
}
