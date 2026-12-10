import { useEffect, useRef, useState } from 'react'
import { api } from '@/api'

/** A form owns its temporary uploads and private copies until saved or abandoned. */
export function useConfigDraft(): string {
  const [draftId] = useState(() => crypto.randomUUID())
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    const release = (): void => {
      void api.releaseConfigDraft(draftId).catch(() => {
        /* Retried on next startup. */
      })
    }
    window.addEventListener('pagehide', release)
    return () => {
      mounted.current = false
      window.removeEventListener('pagehide', release)
      queueMicrotask(() => {
        if (!mounted.current) release()
      })
    }
  }, [draftId])
  return draftId
}
