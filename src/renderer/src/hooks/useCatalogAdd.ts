import { getTranslate } from '@/lib/i18n'
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useToast } from '@/hooks/use-toast'
import { api, IRegistryMod } from '@/api'
import { dispatchAchievementEvent, buildUnlockToasts } from '@/lib/achievements'
import { formatRegistryName } from '@/lib/registryName'
import { REGISTRY_API_URL } from '@shared/registry-config'
import { ARCHIVE_EXTENSIONS, getArchiveExtension } from '@shared/archive'
import { debug } from '@shared/debug'
import { parseBatContent, resolveRelativePaths, deriveFileType } from '@/lib/install/parsers'
import { useRequiredModsActions } from '@/lib/catalog/useRequiredModsActions'
import { sortRequiredModOrder } from '@/lib/catalog/requiredModOrder'
import type { RequiredModEntry, AddFormState } from '@/lib/catalog/types'
import type { IModFile, IAppSettings } from '@shared/schema'

import { withProtocolOffer } from '@/components/catalog/importNotification'
import { createLogger } from '@shared/logger'

const log = createLogger('useCatalogAdd')
interface UseCatalogAddOptions {
  onChange?: (files: IModFile[]) => void
  onImported?: (files: IModFile[]) => void | Promise<void>
  offerProtocol?: boolean
  catalogFiles: IModFile[]
  availableRequiredFiles: IModFile[]
  tryArchiveImport: (filePath: string) => Promise<boolean>
}

const EMPTY_ADD_FORM: AddFormState = {
  name: '',
  filePath: '',
  fileType: 'PK3',
  version: '',
  url: '',
  loadOrder: [],
  sidecarOnly: false,
  category: '',
  configTemplate: null
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function useCatalogAdd({
  onChange,
  onImported,
  offerProtocol = true,
  catalogFiles,
  availableRequiredFiles,
  tryArchiveImport
}: UseCatalogAddOptions) {
  const { toast } = useToast()
  const queryClient = useQueryClient()

  const [isAddModalOpen, setIsAddModalOpen] = useState(false)
  const [isAddingFile, setIsAddingFile] = useState(false)

  const [addForm, setAddForm] = useState<AddFormState>(EMPTY_ADD_FORM)

  const [lastLookupHash, setLastLookupHash] = useState<string | null>(null)
  const [lastLookupFound, setLastLookupFound] = useState<boolean>(false)
  const [lastLookupData, setLastLookupData] = useState<IRegistryMod | null>(null)

  const resetLookupState = (): void => {
    setLastLookupHash(null)
    setLastLookupFound(false)
    setLastLookupData(null)
  }

  const resetAddForm = (): void => {
    setAddForm(EMPTY_ADD_FORM)
    resetLookupState()
  }

  const addRequiredMods = useRequiredModsActions(
    addForm.loadOrder,
    (updater) =>
      setAddForm((prev) => ({
        ...prev,
        loadOrder: typeof updater === 'function' ? updater(prev.loadOrder) : updater
      })),
    catalogFiles,
    toast
  )

  const selectableFilesForAdd = availableRequiredFiles.filter(
    (f) => !addForm.loadOrder.some((r) => r.hash === f.hashValue)
  )

  const processRequiredMods = async (
    requiredMods: RequiredModEntry[],
    mainHash?: string
  ): Promise<Record<string, number>> => {
    const result: Record<string, number> = {}

    for (const req of requiredMods) {
      if (req.isMain) {
        if (mainHash) {
          result[mainHash] = req.offset
        }
        continue
      }

      if (req.isNew && req.filePath) {
        // Hash the source; addToCatalog copies it into the mods dir only when
        // this content isn't catalogued yet.
        const hash = await api.computeHash(req.filePath)
        if (!hash) continue

        const fileName = req.filePath.split(/[\\/]/).pop() || req.filePath
        const reqFileType = deriveFileType(fileName.split('.').pop()?.toUpperCase() || '')

        await api.addToCatalog({
          name: req.name,
          filePath: req.filePath,
          fileType: reqFileType,
          fileName: fileName,
          hashValue: hash,
          sidecarOnly: req.sidecarOnly
        })

        result[hash] = req.offset
      } else if (req.hash) {
        result[req.hash] = req.offset
      }
    }

    return result
  }

  const completeImport = async (file: IModFile): Promise<void> => {
    const freshCatalog = await api.getModFileCatalog()
    queryClient.setQueryData(['/api/mod-files/catalog'], freshCatalog)
    queryClient.invalidateQueries({ queryKey: ['/api/mod-files/catalog/search'] })
    onChange?.(freshCatalog)
    await onImported?.([file])
    resetLookupState()
    setIsAddModalOpen(false)
    setAddForm(EMPTY_ADD_FORM)
  }

  const handleAddFile = async (trashOriginal = false): Promise<void> => {
    const { t } = getTranslate('desktop')

    if (!addForm.filePath.trim() || isAddingFile) return

    // Typing an archive path must follow the same scan/import flow as browsing.
    if (getArchiveExtension(addForm.filePath)) {
      await tryArchiveImport(addForm.filePath)
      return
    }

    const fileName = addForm.filePath.split(/[\\/]/).pop() || addForm.filePath
    const prettyName = addForm.name.trim() || fileName.replace(/\.[^.]+$/, '')
    const fileType = deriveFileType(fileName.split('.').pop()?.toUpperCase() || '')

    setIsAddingFile(true)
    try {
      // Hash the source instead of copying it first: content that is already
      // catalogued must never be copied into the mods dir a second time.
      const hashValue = await api.computeHash(addForm.filePath)

      const duplicate = catalogFiles.find((f) => f.hashValue === hashValue)
      if (duplicate && (!duplicate.storage || duplicate.availability === 'available')) {
        toast(
          withProtocolOffer(
            {
              title: 'SYSTEM: already_in_catalog',
              description: t(
                'catalog.addFlow.isAlreadyInYourCatalogNothingWasAdded',
                '"{fileName}" is already in your catalog — nothing was added.',
                { fileName: String(duplicate.name || duplicate.fileName) }
              ),
              variant: 'default'
            },
            [duplicate],
            offerProtocol,
            trashOriginal
              ? { outcome: 'kept', reason: duplicate.storage ? 'protected' : 'not-copied' }
              : undefined
          )
        )
        if (onImported || offerProtocol) {
          await completeImport(duplicate)
        }
        return
      }

      const selfRefCheck = addForm.loadOrder.some(
        (r) => r.isNew && !r.isMain && r.filePath === addForm.filePath
      )
      if (selfRefCheck) {
        toast({
          title: 'SYSTEM: circular_ref',
          description: t('catalog.addFlow.aModCannotRequireItself', 'A mod cannot require itself'),
          variant: 'destructive'
        })
        return
      }

      const processedLoadOrder = await processRequiredMods(addForm.loadOrder, hashValue)

      // The server copies the source into the mods dir, and answers with the
      // entry that owns this hash — the new one, or one added concurrently.
      const {
        file: savedFile,
        existing,
        restored,
        sourceCleanup
      } = await api.addToCatalog(
        {
          name: prettyName,
          filePath: addForm.filePath,
          fileType,
          fileName,
          version: addForm.version,
          url: addForm.url,
          hashValue,
          loadOrder: processedLoadOrder,
          sidecarOnly: addForm.sidecarOnly,
          category: addForm.category || undefined,
          configTemplate: addForm.configTemplate
            ? {
                configFile: addForm.configTemplate.configFile,
                name: addForm.configTemplate.name,
                originalFileName: addForm.configTemplate.originalFileName,
                sourcePortFamily: addForm.configTemplate.sourcePortFamily,
                md5Hash: addForm.configTemplate.md5Hash
              }
            : undefined
        },
        trashOriginal
      )

      if (existing) {
        toast(
          withProtocolOffer(
            {
              title: restored ? 'SYSTEM: file_restored' : 'SYSTEM: already_in_catalog',
              description: restored
                ? t('libraries.restored', 'Restored "{name}" to your managed mod folder.', {
                    name: String(savedFile.name || savedFile.fileName)
                  })
                : t(
                    'catalog.addFlow.isAlreadyInYourCatalogNothingWasAdded',
                    '"{fileName}" is already in your catalog — nothing was added.',
                    { fileName: String(savedFile.name || savedFile.fileName) }
                  ),
              variant: 'default'
            },
            [savedFile],
            offerProtocol,
            sourceCleanup
          )
        )
        await completeImport(savedFile)
        return
      }

      if (lastLookupHash === hashValue) {
        let shouldSubmit = false

        if (!lastLookupFound) {
          shouldSubmit = true
        } else if (lastLookupData) {
          const urlInRegistry = lastLookupData.urls?.some((u) => u.url === addForm.url)
          const hasNewUrl = !!(addForm.url && !urlInRegistry)
          const hasNewVersion = !!(addForm.version && !lastLookupData.version)
          shouldSubmit = hasNewUrl || hasNewVersion
        }

        if (shouldSubmit && addForm.url) {
          void api.submitToPending(
            {
              hash: hashValue,
              suggested_name: prettyName,
              url: addForm.url,
              version: addForm.version || undefined,
              category: addForm.category || undefined,
              is_sidecar: addForm.sidecarOnly ? 1 : 0,
              load_order: processedLoadOrder ? JSON.stringify(processedLoadOrder) : undefined
            },
            REGISTRY_API_URL
          )
        }
      }

      for (const req of addForm.loadOrder) {
        if (req.isMain) continue
        if (req.isNew && req.filePath) continue
        const reqFile = catalogFiles.find((f) => f.hashValue === req.hash)
        if (reqFile) {
          const updates: Partial<IModFile> = {
            requiredBy: [...(reqFile.requiredBy || []), hashValue].filter(Boolean)
          }
          if (req.sidecarOnly !== reqFile.sidecarOnly) {
            updates.sidecarOnly = req.sidecarOnly
          }
          await api.updateInCatalog(reqFile.id, updates)
        }
      }

      const result = await dispatchAchievementEvent({
        type: 'MOD_FILE_ADDED',
        count: 1
      })
      const unlockToasts = buildUnlockToasts(result)
      for (const t of unlockToasts) {
        toast({
          title: t.title,
          description: t.description,
          duration: t.duration as 6000 | 8000
        })
      }

      toast(
        withProtocolOffer(
          {
            title: 'SYSTEM: add_success',
            description: t(
              'catalog.addFlow.addedToYourModFileCatalog',
              'Added "{prettyName}" to your mod file catalog.',
              { prettyName: String(prettyName) }
            )
          },
          [savedFile],
          offerProtocol,
          sourceCleanup
        )
      )

      await completeImport(savedFile)
    } catch (error: unknown) {
      toast({
        title: 'FATAL: add_failed',
        description: t('catalog.addFlow.failedToAddFile', 'Failed to add file: {error}', {
          error: String(error)
        }),
        variant: 'destructive'
      })
    } finally {
      setIsAddingFile(false)
    }
  }

  const initializeAddFormFromPath = async (
    filePath: string
  ): Promise<Partial<typeof addForm> | null> => {
    const { t } = getTranslate('desktop')

    const fileName = filePath.split(/[\\/]/).pop() || ''
    const name = fileName.replace(/\.[^.]+$/, '')
    const fileType = deriveFileType(fileName.split('.').pop()?.toUpperCase() || '')

    const hashingToast = toast({
      title: 'SYSTEM: hashing',
      description: t(
        'catalog.addFlow.hashingThisCanTakeAWhileForLargeFiles',
        'Hashing {fileName} — this can take a while for large files.',
        { fileName: String(fileName) }
      )
    })

    let hash = ''
    try {
      hash = await api.computeHash(filePath)
      debug('[Registry] Computed hash:', hash)
    } catch {
      log.error('Failed to compute hash')
    } finally {
      hashingToast.dismiss()
    }

    let settings: IAppSettings | null = null
    try {
      settings = await api.getSettings()
    } catch {
      log.error('Failed to fetch settings')
    }

    let registryData: IRegistryMod | null = null
    if (settings?.registryLookupEnabled && hash) {
      try {
        registryData = await api.lookupMod(hash, REGISTRY_API_URL)
      } catch (error: unknown) {
        log.error('[Registry] Lookup failed:', error)
      }
    }

    if (registryData) {
      setLastLookupHash(hash)
      setLastLookupFound(true)
      setLastLookupData(registryData)
    } else {
      setLastLookupHash(hash)
      setLastLookupFound(false)
      setLastLookupData(null)
    }

    const mainEntry = {
      hash: hash || '',
      name,
      filePath,
      isNew: true,
      offset: registryData?.load_order?.[hash] ?? 1,
      sidecarOnly: false,
      isMain: true
    }

    const updatedForm: Partial<typeof addForm> = {
      filePath,
      name: registryData?.family_name
        ? formatRegistryName(registryData.family_name, registryData.display_name)
        : name,
      fileType,
      version: registryData?.version || '',
      url: '',
      loadOrder: [mainEntry],
      sidecarOnly: registryData?.is_sidecar === 1
    }

    if (registryData?.category) {
      updatedForm.category = registryData.category
    }

    if (registryData?.urls && registryData.urls.length > 0) {
      let selectedUrl = registryData.urls[0].url
      if (settings?.databaseLinkPresets && settings?.selectedPresetIndex !== undefined) {
        const preset = settings.databaseLinkPresets[settings.selectedPresetIndex]
        if (preset) {
          try {
            const presetDomain = new URL(preset.url).hostname.replace('www.', '')
            const matchingUrl = registryData.urls.find(
              (u) => u.domain.replace('www.', '') === presetDomain
            )
            if (matchingUrl) selectedUrl = matchingUrl.url
          } catch {
            // use default
          }
        }
      }
      updatedForm.url = selectedUrl
    }

    if (registryData?.load_order) {
      const loadOrderEntries = Object.entries(registryData.load_order)
        .filter(([h]) => h !== hash)
        .map(([h, offset]) => ({
          hash: h,
          name: h,
          filePath: '',
          isNew: false,
          offset: offset as number,
          sidecarOnly: false
        }))
      updatedForm.loadOrder = sortRequiredModOrder([mainEntry, ...loadOrderEntries])
    }

    debug('[Registry] Setting form with:', updatedForm)
    return updatedForm
  }

  const handleBrowseFile = async (): Promise<void> => {
    const { t } = getTranslate('desktop')

    try {
      const result = await api.showOpenDialog({
        title: t('catalog.addFlow.selectModFile', 'Select Mod File'),
        properties: ['openFile'],
        filters: [
          {
            name: t('catalog.addFlow.modStuff', 'Mod stuff'),
            extensions: ['wad', 'pk3', 'pk7', 'ipk3', 'deh', 'bex', 'bat', ...ARCHIVE_EXTENSIONS]
          }
        ]
      })

      if (!result.canceled && result.filePaths.length > 0) {
        const selectedPath = result.filePaths[0]

        if (getArchiveExtension(selectedPath)) {
          await tryArchiveImport(selectedPath)
          return
        }

        if (selectedPath.toLowerCase().endsWith('.bat')) {
          try {
            const content = await api.readFile(selectedPath)
            const parsed = parseBatContent(content)
            const resolvedFiles = resolveRelativePaths(selectedPath, parsed.modFiles)

            if (resolvedFiles.length === 0) {
              toast({
                title: 'FATAL: bat_no_files',
                description: t(
                  'catalog.addFlow.noFileEntriesFoundInBatFile',
                  'No -file entries found in .bat file'
                ),
                variant: 'destructive'
              })
              return
            }

            const updatedForm = await initializeAddFormFromPath(resolvedFiles[0])
            if (!updatedForm) return

            const additionalReqs = resolvedFiles.slice(1).map((fp, idx) => ({
              hash: '',
              name:
                fp
                  .split(/[\\/]/)
                  .pop()
                  ?.replace(/\.[^.]+$/, '') || fp,
              filePath: fp,
              isNew: true,
              offset: (updatedForm.loadOrder?.length || 0) + idx + 1,
              sidecarOnly: false
            }))

            updatedForm.loadOrder = [...(updatedForm.loadOrder || []), ...additionalReqs]
            setAddForm((prev) => ({ ...prev, ...updatedForm }) as typeof addForm)
            setIsAddModalOpen(true)
          } catch (error: unknown) {
            log.error('Failed to parse .bat:', error)
            toast({
              title: 'FATAL: bat_parse_failed',
              description: t('catalog.addFlow.failedToParseBatFile', 'Failed to parse .bat file'),
              variant: 'destructive'
            })
          }
          return
        }

        const updatedForm = await initializeAddFormFromPath(selectedPath)
        if (updatedForm) {
          setAddForm((prev) => ({ ...prev, ...updatedForm }) as typeof addForm)
          setIsAddModalOpen(true)
        }
      }
    } catch (error: unknown) {
      log.error('Failed to open file dialog:', error)
    }
  }

  const handleBrowseConfigFile = async (): Promise<void> => {
    const { t } = getTranslate('desktop')

    try {
      const result = await api.showOpenDialog({
        title: t('catalog.addFlow.selectConfigFile', 'Select Config File'),
        properties: ['openFile'],
        filters: [
          {
            name: t('catalog.addFlow.configFiles', 'Config files'),
            extensions: ['cfg', 'ini', 'conf', 'json']
          }
        ]
      })

      if (!result.canceled && result.filePaths.length > 0) {
        const configPath = result.filePaths[0]
        const uploadResult = await api.uploadConfigFile(configPath)
        setAddForm((prev) => ({
          ...prev,
          configTemplate: {
            filePath: configPath,
            configFile: uploadResult.configFile,
            originalFileName: configPath.split(/[\\/]/).pop(),
            md5Hash: uploadResult.hash
          }
        }))
        toast({
          title: 'SYSTEM: config_linked',
          description: t('catalog.addFlow.configTemplateLinked', 'Config template linked: {name}', {
            name: String(configPath.split(/[\\/]/).pop())
          })
        })
      }
    } catch (error: unknown) {
      log.error('Failed to browse config file:', error)
      toast({
        title: 'FATAL: config_link_failed',
        description: t(
          'catalog.addFlow.failedToLinkConfigFile',
          'Failed to link config file: {error}',
          { error: String(error) }
        ),
        variant: 'destructive'
      })
    }
  }

  const handleClearConfigFile = (): void => {
    setAddForm((prev) => ({ ...prev, configTemplate: null }))
  }

  return {
    addForm,
    setAddForm,
    isAddModalOpen,
    setIsAddModalOpen,
    isAddingFile,
    lastLookupHash,
    lastLookupFound,
    lastLookupData,
    selectableFilesForAdd,
    addRequiredMods,
    handleAddFile,
    initializeAddFormFromPath,
    handleBrowseFile,
    handleBrowseConfigFile,
    handleClearConfigFile,
    resetLookupState,
    resetAddForm
  }
}
