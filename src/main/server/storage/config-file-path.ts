import path from 'path'
import { CFGS_DIR } from './paths'

export function storedConfigPath(fileName: string): string {
  if (!fileName || !/^[\w.-]+\.(ini|cfg|conf|json)$/i.test(fileName) || fileName.includes('..'))
    throw new Error('Invalid configuration filename')
  return path.join(CFGS_DIR, fileName)
}
