import { useTranslate } from '@tolgee/react'
import { Loader2, Plus, X } from 'lucide-react'
import type { IModFile } from '@shared/schema'
import { Button } from '@/components/ui/button'

interface Props {
  files: IModFile[]
  busy: boolean
  onCreate: () => void
  onDismiss: () => void
}

export function PostImportProtocolOffer({
  files,
  busy,
  onCreate,
  onDismiss
}: Props): React.ReactElement | null {
  const { t } = useTranslate('desktop')
  if (!files.length) return null

  return (
    <section
      data-testid="post-import-protocol-offer"
      className="rounded-md border border-accent-highlight/40 bg-app-secondary p-4"
      aria-busy={busy}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-2">
          <div role="status">
            <h3 className="text-sm font-semibold text-app-primary">
              {t('catalog.postImport.title', 'Create a protocol?')}
            </h3>
            <p className="mt-1 text-sm text-app-muted">
              {t(
                'catalog.postImport.description',
                'Use {count, plural, one {this mod file} other {these # mod files}} in a new protocol. Review its settings before saving.',
                { count: files.length }
              )}
            </p>
          </div>
          <ul className="max-h-24 overflow-y-auto text-sm text-app-secondary break-words">
            {files.map((file) => (
              <li key={file.id}>{file.name || file.fileName || file.id}</li>
            ))}
          </ul>
          <Button
            type="button"
            size="sm"
            className="bg-accent-highlight"
            disabled={busy}
            onClick={onCreate}
          >
            {busy ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Plus className="mr-2 h-4 w-4" />
            )}
            {t('catalog.selection.createProtocol', 'Create Protocol')}
          </Button>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          disabled={busy}
          onClick={onDismiss}
          aria-label={t('catalog.postImport.dismiss', 'Dismiss protocol offer')}
        >
          <X className="h-4 w-4" />
        </Button>
      </div>
    </section>
  )
}
