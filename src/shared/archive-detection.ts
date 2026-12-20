import { getArchiveExtension } from './archive'

export type ArchiveImportMode = 'extract' | 'archive'
export type ArchiveDetectionReason =
  'resources' | 'standalone' | 'mixed' | 'rar' | 'rarResources' | 'empty'

export interface ArchiveImportDetection {
  mode: ArchiveImportMode | null
  reason: ArchiveDetectionReason
}

interface ArchiveStructure {
  supported: { relativePath: string }[]
  skipped: { relativePath: string }[]
  batFiles?: unknown
}

const ENGINE_DEFINITIONS = new Set([
  'zscript',
  'decorate',
  'mapinfo',
  'zmapinfo',
  'umapinfo',
  'gameinfo',
  'iwadinfo',
  'complvl',
  'gldefs',
  'sndinfo',
  'sndseq',
  'sbarinfo',
  'menudef',
  'textures',
  'modeldef',
  'animdefs',
  'terrain',
  'cvarinfo',
  'keyconf',
  'language',
  'fontdefs'
])

// Match the enclosing-folder rules in GZDoom/UZDoom's FindCommonFolder and
// GetReserved. Resource namespaces are never themselves enclosing folders.
const RESOURCE_FOLDERS = new Set([
  'flats',
  'textures',
  'hires',
  'sprites',
  'voxels',
  'colormaps',
  'acs',
  'maps',
  'voices',
  'patches',
  'graphics',
  'sounds',
  'music',
  'materials',
  'models',
  'fonts',
  'brightmaps',
  'filter'
])
const WRAPPER_DEFINITIONS = new Set([
  'mapinfo',
  'zmapinfo',
  'umapinfo',
  'gameinfo',
  'sndinfo',
  'sndseq',
  'sbarinfo',
  'menudef',
  'gldefs',
  'animdefs',
  'decorate',
  'zscript',
  'iwadinfo',
  'complvl',
  'terrain'
])

// Match populated engine namespaces, not arbitrary folders or loose screenshots.
const RESOURCE_PATH =
  /^(?:(?:sprites|textures|flats|patches|graphics|hires)\/.*\.(?:png|jpg|jpeg|tga|pcx|lmp)|(?:sounds|music)\/.*\.(?:wav|ogg|flac|mp3|mid|midi|mus|mod|xm|it|s3m|voc)|maps\/.*\.wad|acs\/.*\.(?:o|obj|lmp)|voxels\/.*\.(?:kvx|vox))$/

function normalize(relativePath: string): string {
  return relativePath
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/)+/, '')
    .toLowerCase()
}

function isJunk(file: string): boolean {
  return (
    file.startsWith('__macosx/') || /(?:^|\/)(?:\.ds_store|thumbs\.db|desktop\.ini)$/.test(file)
  )
}

function isEngineDefinition(file: string): boolean {
  return !file.includes('/') && ENGINE_DEFINITIONS.has(file.replace(/\.(?:txt|zs|zsc)$/, ''))
}

function isResource(file: string): boolean {
  return isEngineDefinition(file) || RESOURCE_PATH.test(file)
}

function isDocumentation(file: string): boolean {
  return (
    /\.(?:txt|md|nfo|pdf|rtf)$/.test(file) ||
    /(?:^|\/)(?:readme|license|licence|copying|changelog|credits)$/.test(file) ||
    /^(?:docs?|screenshots?)\/.*\.(?:png|jpg|jpeg|html)$/.test(file)
  )
}

function resourceWrapperPrefix(files: string[]): string {
  // The engine filters Mac resource forks before checking the shared folder.
  // Other root files, including documentation, can prevent it from being stripped.
  const visible = files.filter((file) => !/(^|\/)__macosx\//.test(file)).sort()
  const first = visible[0]
  if (!first || visible.some((file) => file.startsWith('filter/'))) return ''
  const slash = first.indexOf('/')
  if (slash < 0 || RESOURCE_FOLDERS.has(first.slice(0, slash))) return ''

  const outer = first.slice(0, slash + 1)
  let prefix = first.slice(0, first.lastIndexOf('/') + 1)
  for (const file of visible) {
    if (!file.startsWith(prefix)) {
      prefix = outer
      if (!file.startsWith(prefix)) return ''
    }
  }

  const hasDefinition = visible.some((file) => {
    const relative = file.slice(prefix.length)
    return (
      relative.startsWith('maps/') ||
      (!relative.includes('/') &&
        WRAPPER_DEFINITIONS.has(relative.replace(/\.(?:txt|zs|zsc)$/, '')))
    )
  })
  return hasDefinition ? prefix : ''
}

/** Local hints only. Unknown or conflicting layouts require an explicit choice. */
export function detectArchiveImport(
  archivePath: string,
  scan: ArchiveStructure
): ArchiveImportDetection {
  const isRar = getArchiveExtension(archivePath) === 'rar'

  const supportedPaths = scan.supported.map((file) => normalize(file.relativePath))
  const skippedPaths = scan.skipped.map((file) => normalize(file.relativePath))
  const allPaths = [...supportedPaths, ...skippedPaths]
  const files = allPaths.filter((file) => !isJunk(file))
  if (files.length === 0) return { mode: null, reason: 'empty' }

  // A bundled engine or launcher may need an installation step we cannot infer.
  if (
    scan.batFiles ||
    files.some((file) => /\.(?:exe|dll|so|dylib|appimage|bat|cmd|sh)$/.test(file))
  ) {
    return { mode: null, reason: 'mixed' }
  }

  // Inspect the effective mod root without changing any paths or archive bytes.
  const prefix = resourceWrapperPrefix(allPaths)
  const supported = supportedPaths
    .filter((file) => !isJunk(file))
    .map((file) => file.slice(prefix.length))
  const skipped = skippedPaths
    .filter((file) => !isJunk(file))
    .map((file) => file.slice(prefix.length))
  const resources = [...supported, ...skipped]

  if (resources.some(isResource)) {
    // Keep packaged resources together, but don't guess for bundles that also
    // contain other packages or standalone mods in unrelated folders.
    if (
      supported.some(
        (file) => /\.(?:pk3|pk7|ipk3|zip)$/.test(file) || (file.includes('/') && !isResource(file))
      )
    ) {
      return { mode: null, reason: 'mixed' }
    }
    return isRar ? { mode: null, reason: 'rarResources' } : { mode: 'archive', reason: 'resources' }
  }

  // Enclosing folders outside the recognised engine rules remain uncertain.
  // Never flatten their resource trees into individual WADs.
  if (
    files.some((file) => {
      const parts = file.split('/')
      return parts.some((_, index) => index > 0 && isResource(parts.slice(index).join('/')))
    })
  ) {
    return { mode: null, reason: 'mixed' }
  }

  if (supported.length > 0 && skipped.every(isDocumentation)) {
    return { mode: 'extract', reason: isRar ? 'rar' : 'standalone' }
  }

  return { mode: null, reason: 'mixed' }
}
