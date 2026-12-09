import { useEffect, useState } from 'react'
import { api } from '@/api'

/** Load the saved default once for each import; per-import changes are never saved. */
export function useImportCleanup(
  open: boolean,
  importKey?: string
): {
  trashOriginal: boolean
  setTrashOriginal: (checked: boolean) => void
  ready: boolean
} {
  const [trashOriginal, setTrashOriginal] = useState(false)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let active = true
    setTrashOriginal(false)
    setReady(false)
    if (open) {
      void api
        .getSettings()
        .then((settings) => {
          if (active) setTrashOriginal(settings.trashOriginalsByDefault === true)
        })
        .catch(() => {})
        .finally(() => {
          if (active) setReady(true)
        })
    }
    return () => {
      active = false
    }
  }, [open, importKey])
  return { trashOriginal, setTrashOriginal, ready }
}
