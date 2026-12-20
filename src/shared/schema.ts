import type { LanguagePreference } from './locales'

// Shared interfaces between main and renderer processes

export interface IProtocol {
  id: string
  name: string
  title?: string // For backward compatibility
  description: string
  version?: string
  author?: string
  website?: string
  releaseDate?: string
  versionId?: string // ID of Doom version/source port
  doomVersionId?: string // Consistently use string for IDs
  sourcePortId?: string // References ISourcePort.id in settings.sourcePorts
  lastLaunchedAt?: string // ISO timestamp, updated when protocol is launched
  createdAt?: string // ISO timestamp, set when protocol is created
  playtimeSeconds?: number // Total accumulated playtime in seconds
  saveDirectory?: string
  launchParameters?: string
  posterImage?: string
  screenshotPath?: string
  files: IModFile[]
  /** Per-protocol isolated config copy. Seeded from a catalog template at creation time. */
  protocolConfig?: ModProtocolConfig
  /** Previous working copies, retained when replacing a protocol's config. */
  configHistory?: ModProtocolConfig[]
}

export type InsertProtocol = Omit<IProtocol, 'id'>

export interface LocalLibrary {
  id: string
  name: string
  rootPath: string
  includeSubfolders: boolean
}

export interface LinkedModStorage {
  kind: 'linked'
  libraryId: string
  relativePath: string
}

export interface LibraryScanFile {
  relativePath: string
  fileName: string
  hashValue: string
  size: number
  mtimeMs: number
  existingId?: number
}

export interface LibraryRegistryProgress {
  total: number
  processed: number
  matched: number
  updated: number
  unavailable: boolean
}

export interface RegistryFileMetadata {
  name?: string
  version?: string
  category?: string
  url?: string
  sidecarOnly?: boolean
  loadOrder?: Record<string, number>
}

export interface RegistryFileProvenance {
  values: RegistryFileMetadata
  overrides: (keyof RegistryFileMetadata)[]
}

export interface LibraryScan {
  id: string
  rootPath: string
  includeSubfolders: boolean
  libraryId?: string
  status: 'scanning' | 'ready' | 'cancelled' | 'error'
  processed: number
  total: number
  files: LibraryScanFile[]
  skippedArchives: number
  registry?: LibraryRegistryProgress
  warnings: string[]
  error?: string
}

export interface IModFile {
  id: number
  name?: string
  fileName?: string
  path?: string
  filePath?: string
  type?: 'wad' | 'pk3' | 'other'
  fileType?: string
  hashValue?: string
  version?: string
  url?: string
  loadOrder?: Record<string, number>
  requiredBy?: string[]
  sidecarOnly?: boolean
  isRequired?: boolean
  category?: string
  /** Config template from catalog — used to seed protocol-specific copies. */
  configTemplate?: ModConfigTemplate
  /** Absent for managed files. Library roots are installation-local. */
  storage?: LinkedModStorage
  /** Derived at read time; never persisted or exported. */
  availability?: 'available' | 'missing' | 'changed' | 'offline'
  libraryName?: string
  /** Last automatically applied values and fields explicitly edited locally. */
  registryMetadata?: RegistryFileProvenance
}

export type InsertModFile = Omit<IModFile, 'id'>

/** Response of `POST /api/mod-files/catalog`. */
export interface AddModFileResult {
  /** The catalogue entry that owns the file — the new one, or the pre-existing match. */
  file: IModFile
  /** True when a catalogue entry with the same content hash already existed. */
  existing: boolean
  /** A missing linked entry was restored using a normal managed import. */
  restored?: boolean
  sourceCleanup?: SourceCleanupResult
}

export interface SourceCleanupResult {
  outcome: 'trashed' | 'kept' | 'failed'
  reason?: 'protected' | 'not-copied' | 'partial-import' | 'source-changed' | 'unverified'
}

export interface ArchiveImportResult {
  files: IModFile[]
  /** Unique catalogue entries, not selected archive paths. Legacy responses omit counts. */
  addedCount?: number
  existingCount?: number
  restoredCount?: number
  sourceCleanup?: SourceCleanupResult
}

/** What happened to an entry's file on disk when it was deleted from the catalogue. */
export type CatalogFileDeleteOutcome =
  /** The file was on disk and is gone now. */
  | 'deleted'
  /** The entry had no path, or nothing was on disk — the requested end state already held. */
  | 'already-absent'
  /** The file is still on disk (permissions, locks, read-only volume). */
  | 'failed'
  /** The caller did not ask for a disk deletion. */
  | 'not-requested'

/** Response of `DELETE /api/mod-files/catalog/:id`. */
export interface DeleteModFileResult {
  fileOutcome: CatalogFileDeleteOutcome
  /** Absolute path the deletion targeted, resolved against the mods directory. */
  filePath?: string
}

/** Each selected catalogue entry is processed once; missing entries are reported separately. */
export interface BulkDeleteModFilesResult {
  results: (DeleteModFileResult & { fileId: number })[]
  missingFileIds: number[]
}

export interface IDoomVersion {
  id: string
  name: string
  slug: string
  args: string
  parameters: string
  defaultIwad: string
  icon: string
  ignored?: boolean
}

export interface IResponseMessage {
  success: boolean
  error?: string
  data?: unknown
}

export interface IDoomVersionDelta {
  added?: IDoomVersion[]
  removed?: IDoomVersion[]
}

export interface IInstallType {
  isAppImage: boolean
  isSystemInstalled: boolean
}

export interface IDatabaseLink {
  name: string
  url: string
}

export type SourcePortFamily =
  'uzdoom' | 'gzdoom' | 'zdoom' | 'zandronum' | 'lzdoom' | 'helion' | 'other'

export interface ISourcePort {
  id: string
  name: string
  executablePath: string
  version?: string
  family: SourcePortFamily
  ignored?: boolean
}

// App settings
export type ThemeMode = 'dark' | 'light' | 'terminal' | 'custom'

// ── Config Template / Protocol Config ────────────────────

/**
 * A config template stored on a catalog mod file entry.
 * When a protocol is created with this mod file, the config
 * is copied into a protocol-specific file (ModProtocolConfig)
 * so each protocol has an isolated copy.
 */
export interface ModConfigTemplate {
  /** Filename in ~/.config/uac/data/cfgs/ (e.g. "a1b2c3d4...cfg") */
  configFile: string
  /** MD5 hash of the config file content (for change detection) */
  md5Hash: string
  name?: string
  originalFileName?: string
  sourcePortFamily?: SourcePortFamily
}

/**
 * A per-protocol isolated config copy. Created at protocol
 * creation time by copying from a catalog ModConfigTemplate,
 * or created blank/fresh with no originating template.
 */
export interface ModProtocolConfig {
  /** Filename in ~/.config/uac/data/cfgs/ (a distinct working revision per replacement) */
  configFile: string
  /** MD5 of the original starting template, if any; never reapplied automatically */
  templateHash?: string
  source?: 'fresh' | 'current' | 'template'
  sourceName?: string
  sourcePortFamily?: SourcePortFamily
}

export interface IAppSettings {
  /** Absent in older settings: follow the supported system language. */
  language?: LanguagePreference
  sourcePorts: ISourcePort[]
  defaultSourcePortId?: string
  defaultDoomVersionId?: string
  theme: ThemeMode
  savegamesPath?: string
  modsDirectory?: string
  screenshotsPath?: string
  wadFilesDirectory?: string
  databaseLinkPresets: IDatabaseLink[]
  selectedPresetIndex: number
  configPath?: string
  autoUpdateEnabled?: boolean
  registryLookupEnabled?: boolean
  registryUuid?: string
  showLaunchPreview?: boolean
  trashOriginalsByDefault?: boolean
  customThemeCss?: string
  defaultView?: 'grid' | 'list' | 'detail'
  /** UI text/spacing scale as a percentage of the browser default (100 = 16px root font-size). Independent of Electron's window zoom. */
  uiScale?: number
  /** @deprecated Migrated to playerData.json — use IPlayerData.rank instead */
  rank?: string
}
export type SettingsDirectoryPaths = Required<
  Pick<IAppSettings, 'wadFilesDirectory' | 'modsDirectory' | 'savegamesPath' | 'screenshotsPath'>
>

export interface IUpdateInfo {
  version: string
  releaseNotes?: string
  status:
    'available' | 'downloading' | 'downloaded' | 'error' | 'idle' | 'checking' | 'not-available'
  percent?: number
  error?: string
  isManual?: boolean
}

export interface IVersionData {
  added?: Array<{ name: string }>
  removed?: Array<{ name: string }>
}

// ── Player Data / Achievements ──────────────────────────
// Stored in ~/.config/uac/playerData.json

export interface IPlayerData {
  /** Current rank id (cadet, marine, sergeant, slayer) */
  rank: string
  /** Index of all tracked achievements, keyed by achievement id */
  achievements: Record<string, IAchievementState>
  /** Accumulated player stats, used as fuel for achievement progress */
  stats: IPlayerStats
}

export interface IAchievementState {
  /** Whether the achievement has been unlocked */
  unlocked: boolean
  /** ISO timestamp of unlock, or undefined */
  unlockedAt?: string
  /** Current progress value (e.g. 7 if 7/10 mod files added) */
  progress: number
  /** The threshold this achievement needs */
  target: number
}

export interface IPlayerStats {
  totalProtocolsCreated: number
  totalProtocolsLaunched: number
  totalModFilesAdded: number
  totalWadsImported: number
  totalPlaytimeSeconds: number
  totalCatalogFilesManaged: number
  protocolsLaunchedThisSession: number
  distinctProtocolsLaunched: string[]
  maxModFilesInSingleProtocol: number
  totalSourcePortsAdded: number
  distinctSourcePortFamilies: string[]
  /** Flag (0 or 1+) set once MAP30 — Icon of Sin — has been reached in any protocol. */
  reachedIconOfSin: number
}
