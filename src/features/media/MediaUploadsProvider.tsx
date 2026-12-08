import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ApiError, apiErrorText } from '../../lib/apiClient'
import { useAuth } from '../auth'
import type { AddVideoUpload } from '../../components/media/AddVideoModal'
import { uploadMedia } from './uploadMedia'
import { useMonitorMedia } from './useFeeds'

export interface UploadJob {
  id: number
  /** What was filled in, kept so a refused upload can be corrected without starting over. */
  request: AddVideoUpload
  status: 'queued' | 'uploading' | 'done' | 'failed'
  progress: number
  /** Failed: why. Done: what still needs attention, if anything. */
  message?: string
  /** The server refused the video or its details, so sending the same again cannot work. */
  refused?: boolean
}

export const isUnfinished = (job: UploadJob) => job.status === 'queued' || job.status === 'uploading'

interface MediaUploadsApi {
  jobs: UploadJob[]
  /** The failed upload being corrected in the Upload Video dialog. */
  editing: UploadJob | null
  add: (request: AddVideoUpload) => void
  retry: (id: number) => void
  /** Cancels an unfinished upload, or takes a finished one off the list. */
  remove: (id: number) => void
  clearFinished: () => void
  edit: (id: number | null) => void
}

const MediaUploadsContext = createContext<MediaUploadsApi | undefined>(undefined)

/**
 * Uploads that carry on while Command Staff use the rest of the app.
 *
 * Mounted around the whole role rather than the Media Library page, so leaving
 * the page does not stop them. Signing out does: they are sent as that user.
 * One clip is sent at a time, so each finishes as early as it can on a slow
 * connection. A stored clip goes straight to the AI, which runs on the server
 * and needs no page open.
 */
export function MediaUploadsProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth()
  const queryClient = useQueryClient()
  const { mutateAsync: monitor } = useMonitorMedia()
  const [jobs, setJobs] = useState<UploadJob[]>([])
  const [editingId, setEditingId] = useState<number | null>(null)

  const nextId = useRef(1)
  const waiting = useRef<Array<{ id: number; request: AddVideoUpload }>>([])
  const active = useRef<{ id: number; controller: AbortController } | null>(null)
  const uploadedByName = session?.name

  const update = useCallback((id: number, change: Partial<UploadJob>) => {
    setJobs((current) => current.map((job) => (job.id === id ? { ...job, ...change } : job)))
  }, [])

  const send = useCallback(
    async (id: number, request: AddVideoUpload, signal: AbortSignal) => {
      update(id, { status: 'uploading' })
      let shown = 0
      try {
        const stored = await uploadMedia(
          { ...request, uploadedByName },
          (percent) => {
            // Progress events come many times a second; only a new percentage is worth a render.
            if (percent === shown) return
            shown = percent
            update(id, { progress: percent })
          },
          signal,
        )
        void queryClient.invalidateQueries({ queryKey: ['media'] })
        if (signal.aborted) return
        let message = stored.geo ? undefined : 'Uploaded. The AI is analysing it. The video has no location in it.'
        try {
          await monitor(stored.id)
        } catch (err) {
          message = `Saved, but the AI has not started: ${apiErrorText(err)} Press Monitor on the clip to start it.`
        }
        update(id, { status: 'done', progress: 100, message })
      } catch (err) {
        if (signal.aborted) {
          // Cancelled uploads are already off the list; this is for one cut short by a development reload.
          update(id, { status: 'failed', message: 'The upload was interrupted.' })
          return
        }
        update(id, {
          status: 'failed',
          // A direct upload's own errors say what to change; the general text would hide that.
          message: request.direct && err instanceof ApiError ? err.message : apiErrorText(err),
          refused: err instanceof ApiError && (err.status === 413 || err.status === 422),
        })
      }
    },
    [monitor, queryClient, update, uploadedByName],
  )

  const enqueue = useCallback(
    async (id: number, request: AddVideoUpload) => {
      waiting.current.push({ id, request })
      if (active.current) return
      for (let next = waiting.current.shift(); next; next = waiting.current.shift()) {
        const controller = new AbortController()
        active.current = { id: next.id, controller }
        await send(next.id, next.request, controller.signal)
        active.current = null
      }
    },
    [send],
  )

  const add = useCallback(
    (request: AddVideoUpload) => {
      const id = nextId.current++
      setJobs((current) => [...current, { id, request, status: 'queued', progress: 0 }])
      void enqueue(id, request)
    },
    [enqueue],
  )

  const retry = useCallback(
    (id: number) => {
      const job = jobs.find((j) => j.id === id)
      if (job?.status !== 'failed') return
      update(id, { status: 'queued', progress: 0, message: undefined })
      void enqueue(id, job.request)
    },
    [enqueue, jobs, update],
  )

  const remove = useCallback((id: number) => {
    waiting.current = waiting.current.filter((w) => w.id !== id)
    if (active.current?.id === id) active.current.controller.abort()
    setJobs((current) => current.filter((job) => job.id !== id))
  }, [])

  const clearFinished = useCallback(() => setJobs((current) => current.filter(isUnfinished)), [])

  // Signing out ends this user's uploads.
  useEffect(
    () => () => {
      waiting.current = []
      active.current?.controller.abort()
    },
    [],
  )

  // Closing or reloading the tab would lose them: have the browser ask first.
  const unfinished = jobs.some(isUnfinished)
  useEffect(() => {
    if (!unfinished) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [unfinished])

  const value = useMemo<MediaUploadsApi>(
    () => ({
      jobs,
      editing: jobs.find((job) => job.id === editingId) ?? null,
      add,
      retry,
      remove,
      clearFinished,
      edit: setEditingId,
    }),
    [jobs, editingId, add, retry, remove, clearFinished],
  )

  return <MediaUploadsContext.Provider value={value}>{children}</MediaUploadsContext.Provider>
}

export function useMediaUploads(): MediaUploadsApi {
  const context = useContext(MediaUploadsContext)
  if (!context) throw new Error('useMediaUploads must be used inside MediaUploadsProvider')
  return context
}
