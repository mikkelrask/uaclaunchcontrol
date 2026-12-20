import { useId } from 'react'
import { useTranslate } from '@tolgee/react'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { HelpCircle } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

export function ImportCleanupCheckbox({
  checked,
  onChange,
  disabled,
  partial = false,
  archive = false
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  partial?: boolean
  archive?: boolean
}): React.ReactElement {
  const { t } = useTranslate('desktop')
  const id = useId()
  const help = partial
    ? t(
        'catalog.cleanup.partialHelp',
        'The archive is kept when supported mod files are left unselected.'
      )
    : archive
      ? t(
          'catalog.cleanup.archiveHelp',
          'All supported mod files must be imported. Skipped files stay inside the archive in the system bin. Linked library originals and UAC-managed files are always kept.'
        )
      : t(
          'catalog.cleanup.help',
          'Only copied originals are moved. Linked library originals and UAC-managed files are always kept.'
        )
  return (
    <div className="flex items-center gap-2">
      <Checkbox
        id={id}
        data-testid="trash-import-original"
        checked={checked && !partial}
        disabled={disabled || partial}
        onCheckedChange={(value) => onChange(value === true)}
        aria-describedby={`${id}-help`}
      />
      <Label htmlFor={id} className="cursor-pointer text-sm font-normal leading-5">
        {t('catalog.cleanup.checkbox', 'Move original to bin')}
      </Label>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className="text-app-muted cursor-help"
            aria-label={t('catalog.cleanup.about', 'About source cleanup')}
          >
            <HelpCircle className="h-3.5 w-3.5" />
          </button>
        </TooltipTrigger>
        <TooltipContent className="max-w-xs text-xs">{help}</TooltipContent>
      </Tooltip>
      <span id={`${id}-help`} className="sr-only">
        {help}
      </span>
    </div>
  )
}
