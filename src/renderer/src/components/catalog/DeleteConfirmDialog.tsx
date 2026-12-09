import { T, useTranslate } from '@tolgee/react'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Loader2 } from 'lucide-react'
import type { IModFile } from '@shared/schema'

interface DeleteConfirmDialogProps {
  targets: IModFile[]
  isDeleting: boolean
  deleteFromDisk: boolean
  onDeleteFromDiskChange: (checked: boolean) => void
  onCancel: () => void
  onConfirm: () => void
}

export function DeleteConfirmDialog({
  targets,
  isDeleting,
  deleteFromDisk,
  onDeleteFromDiskChange,
  onCancel,
  onConfirm
}: DeleteConfirmDialogProps): React.ReactElement {
  const { t } = useTranslate('desktop')
  const managedCount = targets.filter((file) => !file.storage).length
  const linkedCount = targets.length - managedCount
  const target = targets[0]

  return (
    <Dialog open={targets.length > 0} onOpenChange={(open) => !open && !isDeleting && onCancel()}>
      <DialogContent
        className="sm:max-w-md"
        data-testid="catalog-delete-dialog"
        aria-busy={isDeleting}
      >
        <DialogHeader>
          <DialogTitle>{t('catalog.delete.removeFromCatalog', 'Remove from catalog')}</DialogTitle>
          <DialogDescription>
            {targets.length > 1 ? (
              t(
                'catalog.delete.confirmBulk',
                'Remove {count} selected files from your mod file catalog?',
                { count: targets.length }
              )
            ) : (
              <T
                ns="desktop"
                keyName="catalog.delete.areYouSureYouWantToRemoveFromYour"
                defaultValue={
                  'Are you sure you want to remove {strong} from your mod file catalog?'
                }
                params={{ strong: <strong>{target ? target.name || target.fileName : ''}</strong> }}
              />
            )}
          </DialogDescription>
        </DialogHeader>
        {targets.length > 1 && (
          <ul
            className="max-h-48 overflow-y-auto space-y-1 text-sm break-words"
            aria-label={t('catalog.delete.selectedFiles', 'Files to remove')}
          >
            {targets.map((file) => (
              <li key={file.id}>{file.name || file.fileName || file.id}</li>
            ))}
          </ul>
        )}
        {linkedCount > 0 && (
          <p className="text-sm text-app-muted">
            {targets.length === 1
              ? t(
                  'libraries.deleteLeavesOriginal',
                  'This file is linked from your library. Removing it from UAC leaves the original file untouched.'
                )
              : t(
                  'catalog.delete.linkedOriginalsSafe',
                  '{count, plural, one {# linked library original will be left untouched, including when disk deletion is selected.} other {# linked library originals will be left untouched, including when disk deletion is selected.}}',
                  { count: linkedCount }
                )}
          </p>
        )}
        {managedCount > 0 && (
          <label className="flex items-center gap-2 text-sm cursor-pointer py-2">
            <Checkbox
              checked={deleteFromDisk}
              disabled={isDeleting}
              onCheckedChange={(checked) => onDeleteFromDiskChange(checked === true)}
            />
            <span>
              {targets.length === 1
                ? t('catalog.delete.alsoDeleteTheFileFromDisk', 'Also delete the file from disk')
                : t(
                    'catalog.delete.alsoDeleteManagedFiles',
                    'Also delete {count, plural, one {# managed file} other {# managed files}} from disk',
                    { count: managedCount }
                  )}
            </span>
          </label>
        )}
        {managedCount > 0 && deleteFromDisk && (
          <p className="text-sm text-destructive" role="note">
            {t(
              'catalog.delete.diskWarning',
              'Disk deletion is permanent. Protocols using these files may no longer launch.'
            )}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" disabled={isDeleting} onClick={onCancel}>
            {t('catalog.delete.cancel', 'Cancel')}
          </Button>
          <Button variant="destructive" disabled={isDeleting} onClick={onConfirm}>
            {isDeleting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {isDeleting
              ? t('catalog.delete.removing', 'Removing…')
              : t('catalog.delete.delete', 'Delete')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
