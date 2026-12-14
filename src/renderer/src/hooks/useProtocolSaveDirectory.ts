import { useEffect, useRef, useState } from 'react'
import type { UseFormReturn } from 'react-hook-form'
import type { z } from 'zod'
import { api } from '@/api'
import type { formSchema } from '@/lib/install/schema'
import { deriveSaveDirectory } from '@/lib/install/saveDirectory'

/** Automatic folders are reserved per form; explicitly typed paths remain the user's choice. */
export function useProtocolSaveDirectory(
  form: UseFormReturn<z.infer<typeof formSchema>>,
  savegamesPath: string | undefined,
  draftId: string
) {
  const title = form.watch('title')
  const manual = useRef(false)
  const [isPending, setIsPending] = useState(false)
  const [error, setError] = useState<string>()
  useEffect(() => {
    const subscription = form.watch((_values, info) => {
      if (info.name === 'saveDirectory' && info.type === 'change') {
        manual.current = !!form.getValues('saveDirectory')
        setError(undefined)
        form.clearErrors('saveDirectory')
      }
    })
    return () => subscription.unsubscribe()
  }, [form])

  const prepare = async (): Promise<string> => {
    if (manual.current || !form.getValues('title')?.trim() || !savegamesPath)
      return form.getValues('saveDirectory') || ''
    const currentTitle = form.getValues('title')
    const directory = await api.suggestSaveDirectory(currentTitle, draftId)
    if (currentTitle !== form.getValues('title'))
      throw new Error('The title changed while choosing a save folder. Try again.')
    if (!manual.current) {
      form.setValue('saveDirectory', directory, { shouldValidate: true })
      form.clearErrors('saveDirectory')
      setError(undefined)
    }
    return form.getValues('saveDirectory') || ''
  }
  useEffect(() => {
    if (!title?.trim() || !savegamesPath || manual.current) return
    let cancelled = false
    setIsPending(true)
    const currentTitle = title
    // Keep the command preview responsive while the filesystem check runs.
    form.setValue('saveDirectory', deriveSaveDirectory(title, '', savegamesPath))
    const timer = setTimeout(() => {
      void api
        .suggestSaveDirectory(currentTitle, draftId)
        .then((directory) => {
          if (cancelled || manual.current) return
          form.setValue('saveDirectory', directory, { shouldValidate: true })
          form.clearErrors('saveDirectory')
          setError(undefined)
        })
        .catch((cause) => {
          if (cancelled || manual.current) return
          const message = cause instanceof Error ? cause.message : String(cause)
          setError(message)
          form.setError('saveDirectory', { type: 'directory', message })
        })
        .finally(() => {
          if (!cancelled) setIsPending(false)
        })
    }, 150)
    return () => {
      cancelled = true
      clearTimeout(timer)
      setIsPending(false)
    }
  }, [title, savegamesPath, draftId, form])
  return { prepare, isPending, error }
}
