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
  'gameinfo',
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

// Match populated engine namespaces, not arbitrary folders or loose screenshots.
const RESOURCE_PATH =
  /^(?:(?:sprites|textures|flats|patches|graphics|hires)\/.*\.(?:png|jpg|jpeg|tga|pcx|lmp)|(?:sounds|music)\/.*\.(?:wav|ogg|flac|mp3|mid|midi|mus|mod|xm|it|s3m|voc)|maps\/.*\.wad|acs\/.*\.(?:o|obj)|voxels\/.*\.(?:kvx|vox))$/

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

/** Local hints only. Unknown or conflicting layouts require an explicit choice. */
export function detectArchiveImport(
  archivePath: string,
  scan: ArchiveStructure
): ArchiveImportDetection {
  const isRar = getArchiveExtension(archivePath) === 'rar'

  const supported = scan.supported
    .map((file) => normalize(file.relativePath))
    .filter((file) => !isJunk(file))
  const skipped = scan.skipped
    .map((file) => normalize(file.relativePath))
    .filter((file) => !isJunk(file))
  const files = [...supported, ...skipped]
  if (files.length === 0) return { mode: null, reason: 'empty' }

  // A bundled engine or launcher may need an installation step we cannot infer.
  if (
    scan.batFiles ||
    files.some((file) => /\.(?:exe|dll|so|dylib|appimage|bat|cmd|sh)$/.test(file))
  ) {
    return { mode: null, reason: 'mixed' }
  }

  if (files.some(isResource)) {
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

  // A resource tree inside a wrapper folder is not the same as a loadable root.
  // Never flatten it into separate WADs, nor assume the engine strips the wrapper.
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
