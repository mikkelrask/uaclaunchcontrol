import { getTranslate } from '@/lib/i18n'
// Shared "apply a uac-modpack JSON to the install form" logic — used both by
// the install page's JSON drop (useJsonDrop) and by the registry handoff
// (registryInstall), so a registry "Install Protocol" click behaves exactly
// like dragging an exported protocol JSON onto the install page.
import type { UseFormReturn } from 'react-hook-form'
import type { z } from 'zod'
import type { IModFile, IAppSettings, IDoomVersion, ISourcePort } from '@shared/schema'
import { api } from '@/api'
import { createLogger } from '@shared/logger'
import type { formSchema } from '@/lib/install/schema'
import type { UacModpackImport } from '@/lib/install/types'
import { deriveSaveDirectory } from '@/lib/install/saveDirectory'
import { stripMd5Suffix } from '@shared/wad-names'

const log = createLogger('install/applyModpackImport')

export interface ToastLike {
  (opts: { title: string; description: string; variant?: 'destructive' }): void
  (opts: { title: string; description: string; duration: number }): void
}

export interface ApplyModpackImportOptions {
  draftId?: string
  form: Pick<UseFormReturn<z.infer<typeof formSchema>>, 'setValue' | 'getValues'>
  versions: IDoomVersion[]
  settings: IAppSettings
  setFiles: React.Dispatch<React.SetStateAction<IModFile[]>>
  toast: ToastLike
}

/** Release tags can carry a leading v/g; a display name may carry the version in parentheses. */
function normalizedPortVersion(version: string | undefined): string | undefined {
  return (
    version
      ?.trim()
      .toLowerCase()
      .replace(/^[vg](?=\d)/, '') || undefined
  )
}

function versionInPortName(name: string | undefined): string | undefined {
  return name?.match(/\b[vg]?\d+\.\d+(?:\.\d+)*(?:[-+][a-z0-9.-]+)?/i)?.[0]
}

function installedPortVersion(port: ISourcePort): string | undefined {
  return normalizedPortVersion(port.version || versionInPortName(port.name))
}

/** Exact exported family/version wins; defaults break ties and choose compatible fallbacks. */
export function matchSourcePort(
  sourcePortHint: string | undefined,
  ports: ISourcePort[],
  versionHint?: string,
  defaultSourcePortId?: string
): ISourcePort | undefined {
  const available = ports.filter((port) => !port.ignored)
  const preferred = available.find((port) => port.id === defaultSourcePortId)
  const lower = sourcePortHint?.trim().toLowerCase()
  if (!lower) return preferred || available[0]

  const family = lower.match(/^(uzdoom|gzdoom|zdoom|zandronum|lzdoom|helion|other)\b/)?.[1]
  const candidates = available.filter((port) =>
    family
      ? port.family === family
      : port.family === lower || port.name.toLowerCase().includes(lower)
  )
  const wantedVersion = normalizedPortVersion(versionHint || versionInPortName(sourcePortHint))
  if (wantedVersion) {
    const exact = candidates.filter((port) => installedPortVersion(port) === wantedVersion)
    if (exact.length) return exact.find((port) => port.id === defaultSourcePortId) || exact[0]
  }
  return (
    candidates.find((port) => port.id === defaultSourcePortId) ||
    candidates[0] ||
    preferred ||
    available[0]
  )
}

/**
 * Reduces a version hint to the game it names. Imports come from other
 * installs, so they carry whatever that install generated: an md5-suffixed
 * download ('wad-freedoom2-<md5>'), a bare IWAD filename ('FREEDOOM2.WAD') or
 * a path to one. All of those mean FreeDoom Phase 2.
 */
function gameKey(hint: string): string {
  const base = hint.split(/[\\/]/).pop() || hint
  return stripMd5Suffix(base.replace(/\.wad$/i, ''))
    .replace(/^wad-/, '')
    .toLowerCase()
}

/**
 * Try to match an imported doom version slug or IWAD filename against the
 * versions configured here.
 */
export function matchDoomVersion(
  slugOrIwad: string | undefined,
  versions: IDoomVersion[]
): IDoomVersion | undefined {
  if (!slugOrIwad || versions.length === 0) return undefined

  // Try slug first
  const bySlug = versions.find((v) => v.slug === slugOrIwad)
  if (bySlug) return bySlug

  // Then the game the hint names, however that install spelled it
  const wanted = gameKey(slugOrIwad)
  if (!wanted) return undefined
  return versions.find((v) => gameKey(v.slug) === wanted || gameKey(v.defaultIwad || '') === wanted)
}

/**
 * Merge a modpack's imported file list against the local catalog, preserving
 * the JSON array's order (that order *is* the load order — see
 * useExportModpack.ts). Matched and missing files must stay interleaved
 * exactly as exported; sorting them into separate buckets first would
 * silently reorder anything that mixed the two.
 */
export function matchImportFiles(
  importFiles: UacModpackImport['files'],
  catalogData: IModFile[],
  importConfigs: UacModpackImport['configs']
): { files: IModFile[]; missingCount: number } {
  const files: IModFile[] = []
  let missingCount = 0

  for (const impFile of importFiles) {
    const catalogMatch = catalogData.find((c) => c.hashValue === impFile.hashValue)

    // Attach configTemplate if configHash is present and config content was written
    const configTemplate =
      impFile.configHash && importConfigs?.[impFile.configHash]
        ? {
            configFile: `${impFile.configHash}.cfg`,
            md5Hash: impFile.configHash,
            ...(importConfigs[impFile.configHash].sourcePortFamily
              ? { sourcePortFamily: importConfigs[impFile.configHash].sourcePortFamily }
              : {}),
            ...(importConfigs[impFile.configHash].fileName
              ? { originalFileName: importConfigs[impFile.configHash].fileName }
              : {})
          }
        : undefined

    if (catalogMatch) {
      files.push({
        ...catalogMatch,
        // Preserve existing template or set from import
        configTemplate: catalogMatch.configTemplate || configTemplate
      })
    } else {
      missingCount++
      files.push({
        id: Date.now() + Math.random(),
        name: impFile.name,
        fileName: impFile.name,
        filePath: '',
        fileType: 'PK3',
        isRequired: true,
        hashValue: impFile.hashValue || '',
        url: impFile.url || '',
        configTemplate
      })
    }
  }

  return { files, missingCount }
}

/**
 * Populate the install form from a parsed uac-modpack import: write embedded
 * configs to disk, import the screenshot, match source port / doom version,
 * and match the file list against the catalog.
 */
export async function applyModpackImport(
  importData: UacModpackImport,
  { form, versions, settings, setFiles, toast, draftId }: ApplyModpackImportOptions
): Promise<void> {
  const { t } = getTranslate('desktop')

  const { game, files: importFiles, configs: importConfigs } = importData

  // A bundled protocol config is its own starting point, independent of any mod.
  const protocolHash = game.protocolConfig?.templateHash
  const bundled = protocolHash ? importConfigs?.[protocolHash] : undefined
  if (game.protocolConfig && !bundled)
    throw new Error(
      'This modpack references a configuration but does not include its contents. Import the original config file separately, or ask for a new modpack export.'
    )

  // Write embedded config files to disk
  if (importConfigs) {
    const entries = Object.entries(importConfigs)
    for (const [hash, cfg] of entries) {
      await api.writeConfigContent(hash, cfg.content, cfg.fileName, draftId)
    }
    if (entries.length > 0) {
      toast({
        title: 'SYSTEM: configs_imported',
        description: t(
          'install.modpack.configsWritten',
          '{count, plural, one {# config file written.} other {# config files written.}}',
          { count: entries.length }
        )
      })
    }
  }

  form.setValue(
    'includedConfig',
    bundled && protocolHash
      ? {
          hash: protocolHash,
          name: bundled.name || game.title || 'Imported protocol',
          sourcePortFamily:
            bundled.sourcePortFamily ||
            game.protocolConfig?.sourcePortFamily ||
            game.sourcePortFamily,
          sourcePortVersion: game.sourcePortVersion
        }
      : undefined
  )
  form.setValue(
    'configTemplates',
    bundled && protocolHash
      ? [
          {
            configFile: `${protocolHash}.cfg`,
            md5Hash: protocolHash,
            name: bundled.name || game.title || 'Imported modpack',
            originalFileName: bundled.fileName,
            sourcePortFamily:
              bundled.sourcePortFamily ||
              game.protocolConfig?.sourcePortFamily ||
              game.sourcePortFamily
          }
        ]
      : []
  )
  form.setValue(
    'configChoice',
    bundled && protocolHash
      ? {
          kind: 'template',
          templateHash: protocolHash,
          sourceName: bundled.name || game.title || 'Imported modpack',
          sourcePortFamily:
            bundled.sourcePortFamily ||
            game.protocolConfig?.sourcePortFamily ||
            game.sourcePortFamily
        }
      : { kind: 'auto' }
  )

  // Populate form
  form.setValue('title', game.title || '')
  form.setValue('description', game.description || '')
  form.setValue('launchParameters', game.launchParameters || '')
  // The export carries no save directory, so derive the same per-protocol one
  // typing the title would have produced.
  form.setValue(
    'saveDirectory',
    deriveSaveDirectory(
      game.title || '',
      form.getValues('saveDirectory') || '',
      settings?.savegamesPath
    ),
    { shouldValidate: true, shouldDirty: true }
  )

  // Screenshot: an embedded base64 image gets written back to disk under a
  // fresh filename; a plain URL is already portable and just passes through
  // (the existing submit flow in InstallPage re-downloads http(s) URLs).
  if (game.screenshot) {
    try {
      const { fileName } = await api.importScreenshot(
        game.screenshot.fileName,
        game.screenshot.data
      )
      form.setValue('screenshotPath', fileName)
    } catch (err: unknown) {
      // Non-fatal — the rest of the import continues — but never fail
      // silently: an empty screenshot field with no explanation reads as a
      // broken import (and on Windows, path/name issues used to do exactly
      // that).
      log.warn('Failed to import screenshot:', err)
      toast({
        title: 'SYSTEM: screenshot_import_failed',
        description: t(
          'install.modpack.screenshotCouldNotBeSaved',
          'Screenshot could not be saved: {error}',
          { error: String(err instanceof Error ? err.message : String(err)) }
        )
      })
    }
  } else if (game.screenshotPath) {
    form.setValue('screenshotPath', game.screenshotPath)
  }

  const ports: ISourcePort[] = settings?.sourcePorts || []
  const requestedFamily = game.sourcePortFamily || game.protocolConfig?.sourcePortFamily
  const versionHint = game.sourcePortVersion || versionInPortName(game.sourcePort)
  const matchedPort = matchSourcePort(
    requestedFamily || game.sourcePort,
    ports,
    versionHint,
    settings.defaultSourcePortId
  )
  form.setValue('sourcePortId', matchedPort?.id || '')
  let sourcePortNotice: string | undefined
  if (
    matchedPort &&
    ((versionHint && installedPortVersion(matchedPort) !== normalizedPortVersion(versionHint)) ||
      (requestedFamily && matchedPort.family !== requestedFamily))
  ) {
    sourcePortNotice = t(
      'protocol.share.portFallback',
      'Requested {requested} is not available among your enabled source ports. Selected {selected}; review the source port under Advanced.',
      {
        requested: requestedFamily
          ? [requestedFamily, versionHint].filter(Boolean).join(' ')
          : game.sourcePort || versionHint || 'source port',
        selected: matchedPort.name
      }
    )
  } else if (!matchedPort) {
    sourcePortNotice = t(
      'protocol.share.noEnabledPorts',
      'No enabled source port is available. Add or enable one in Settings before creating this protocol.'
    )
  }
  form.setValue('sourcePortNotice', sourcePortNotice)

  const matchedVersion = matchDoomVersion(game.doomVersionSlug, versions)
  if (matchedVersion) {
    form.setValue('doomVersionId', matchedVersion.id.toString())
  } else if (game.doomVersionSlug) {
    // Never leave the form sitting on an unrelated default: the launch would
    // quietly use the wrong IWAD.
    toast({
      title: 'SYSTEM: base_wad_unmatched',
      description: t(
        'install.modpack.noLocalWadMatchesPickTheBaseWadBy',
        'No local WAD matches "{doomVersionSlug}" — pick the base WAD by hand.',
        { doomVersionSlug: String(game.doomVersionSlug) }
      ),
      variant: 'destructive'
    })
  }

  // Match import files against catalog
  const catalogData = await api.getModFileCatalog()
  const { files: orderedFiles, missingCount } = matchImportFiles(
    importFiles,
    catalogData,
    importConfigs
  )

  setFiles(orderedFiles)

  if (missingCount > 0) {
    toast({
      title: 'SYSTEM: failed_successfully',
      description: t(
        'install.modpack.filesMatchedMissingShownInRed',
        '{matchedCount, plural, one {# file matched, {missingCount, number} missing (shown in red)} other {# files matched, {missingCount, number} missing (shown in red)}}',
        { matchedCount: orderedFiles.length - missingCount, missingCount }
      )
    })
  } else {
    toast({
      title: 'SYSTEM: import_success',
      description: t('install.modpack.allFilesMatchedFromCatalog', 'All files matched from catalog')
    })
  }
  if (sourcePortNotice)
    toast({
      title: matchedPort
        ? 'SYSTEM: source_port_version_unmatched'
        : 'SYSTEM: source_port_unmatched',
      description: sourcePortNotice,
      variant: 'destructive'
    })
}
