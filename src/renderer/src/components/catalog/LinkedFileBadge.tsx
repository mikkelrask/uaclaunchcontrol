import type { IModFile } from '@shared/schema'
import { useTranslate } from '@tolgee/react'
import { FileWarning, Link2, Unlink } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

export function LinkedFileBadge({
  file,
  compact = false
}: {
  file: IModFile
  compact?: boolean
}): React.ReactElement | null {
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
  const available = file.availability === 'available'
  if (compact) {
    const Icon = available ? Link2 : file.availability === 'offline' ? Unlink : FileWarning
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            data-linked-status={file.availability || 'missing'}
            role="img"
            tabIndex={0}
            aria-label={status}
            className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded cursor-help focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-highlight ${available ? 'text-app-muted' : 'text-amber-500'}`}
          >
            <Icon className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
        </TooltipTrigger>
        <TooltipContent className="max-w-xs text-xs">
          <p className="font-medium">{status}</p>
          {file.libraryName && <p className="break-words">{file.libraryName}</p>}
          <p className="break-all text-app-muted">{file.storage.relativePath}</p>
        </TooltipContent>
      </Tooltip>
    )
  }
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
