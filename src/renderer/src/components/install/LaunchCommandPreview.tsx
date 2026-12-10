import { useTranslate } from '@tolgee/react'
import React from 'react'
import { CopyButton } from '@/components/ui/copy-button'

interface LaunchCommandPreviewProps {
  launchCommand: string
  showPreview?: boolean
  pendingConfig?: boolean
}

/**
 * A small preview box showing the computed launch command string.
 */
export const LaunchCommandPreview: React.FC<LaunchCommandPreviewProps> = ({
  launchCommand,
  showPreview = true,
  pendingConfig = false
}) => {
  const { t } = useTranslate('desktop')

  if (showPreview === false || !launchCommand) return null

  return (
    <div
      data-testid="launch-command-preview"
      className="bg-app-primary border border-app rounded p-3 group"
    >
      <p className="text-[0.625rem] uppercase tracking-widest text-app-muted font-mono font-bold mb-0.5 opacity-60">
        {t('install.preview.launchPreview', 'Launch Preview')}
      </p>
      <div className="flex items-start gap-2">
        <code className="text-xs text-app-muted font-mono break-all opacity-70 flex-1 min-w-0">
          {launchCommand}
        </code>
        <CopyButton text={launchCommand} className="mt-0.5" />
      </div>
      {pendingConfig && (
        <p className="text-xs text-app-muted mt-2">
          {t(
            'config.preview.pending',
            'The private config argument will appear once its working copy is prepared.'
          )}
        </p>
      )}
    </div>
  )
}
