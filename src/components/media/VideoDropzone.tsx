import { useEffect, useRef, useState } from 'react'
import type { DragEvent } from 'react'
import { Film, Upload, X } from 'lucide-react'
import { cn } from '../../lib/cn'

interface VideoDropzoneProps {
  file: File | null
  /** Why the last file was not taken. */
  error: string | null
  /** Everything picked or dropped; a flight log may come along with the video. */
  onFiles: (files: File[]) => void
  onRemove: () => void
}

const sizeText = (bytes: number) =>
  bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${Math.round(bytes / 1_000_000)} MB`

const lengthText = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

/** Drop a video here or click to choose one; once chosen, it shows the video itself. */
export function VideoDropzone({ file, error, onFiles, onRemove }: VideoDropzoneProps) {
  const [dragging, setDragging] = useState(false)

  const drop = {
    onDragOver: (event: DragEvent) => {
      event.preventDefault()
      setDragging(true)
    },
    onDragLeave: (event: DragEvent) => {
      // Moving onto something inside the area is not leaving it.
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false)
    },
    onDrop: (event: DragEvent) => {
      event.preventDefault()
      setDragging(false)
      onFiles([...event.dataTransfer.files])
    },
  }

  return (
    <div {...drop}>
      {file ? (
        <VideoPreview key={`${file.name}-${file.size}-${file.lastModified}`} file={file} dragging={dragging} onRemove={onRemove} />
      ) : (
        <label
          className={cn(
            'group flex h-48 cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-4 text-center transition-colors has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-focus',
            dragging
              ? 'border-accent bg-accent-subtle'
              : error
                ? 'border-danger bg-surface-secondary'
                : 'border-border-strong bg-surface-secondary hover:border-accent hover:bg-accent-subtle',
          )}
        >
          <input
            type="file"
            accept="video/*"
            className="sr-only"
            onChange={(event) => {
              onFiles([...(event.target.files ?? [])])
              event.target.value = ''
            }}
          />
          <span className="flex size-14 items-center justify-center rounded-full bg-accent text-white transition-transform motion-safe:group-hover:-translate-y-0.5">
            <Upload className="size-6" />
          </span>
          <span>
            <span className="block text-base font-semibold text-foreground">
              {dragging ? 'Drop it here' : 'Drop your drone video here'}
            </span>
            <span className="mt-0.5 block text-sm text-foreground-secondary">
              or <span className="font-medium text-foreground underline underline-offset-2">choose a file</span>
            </span>
          </span>
        </label>
      )}
      {error ? (
        <p role="alert" className="mt-1.5 text-xs text-red-400">
          {error}
        </p>
      ) : null}
    </div>
  )
}

function VideoPreview({ file, dragging, onRemove }: { file: File; dragging: boolean; onRemove: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [seconds, setSeconds] = useState<number | null>(null)
  // Some drone recordings (H.265) upload fine but cannot be shown by every browser.
  const [unplayable, setUnplayable] = useState(false)

  useEffect(() => {
    const url = URL.createObjectURL(file)
    // Slightly in, so a frame is drawn instead of black.
    if (videoRef.current) videoRef.current.src = `${url}#t=0.1`
    return () => URL.revokeObjectURL(url)
  }, [file])

  return (
    <div className={cn('overflow-hidden rounded-xl border bg-surface-secondary', dragging ? 'border-accent' : 'border-border-strong')}>
      <div className="relative flex h-48 items-center justify-center bg-black">
        {unplayable ? (
          <span className="flex flex-col items-center gap-2 text-sm text-foreground-secondary">
            <Film className="size-10 text-foreground-muted" />
            No preview for this video. It can still be uploaded.
          </span>
        ) : (
          <video
            ref={videoRef}
            muted
            playsInline
            controls
            preload="metadata"
            aria-label={`Preview of ${file.name}`}
            className="size-full object-contain"
            onLoadedMetadata={(event) => {
              const { duration, videoWidth } = event.currentTarget
              if (Number.isFinite(duration)) setSeconds(duration)
              if (!videoWidth) setUnplayable(true)
            }}
            onError={() => setUnplayable(true)}
          />
        )}
      </div>
      <div className="flex items-center gap-3 border-t border-border px-4 py-2.5">
        <Film className="size-5 shrink-0 text-accent" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-foreground" title={file.name}>
            {file.name}
          </p>
          <p className="text-xs tabular-nums text-foreground-secondary">
            {[sizeText(file.size), seconds === null ? null : lengthText(seconds)].filter(Boolean).join(' · ')}
          </p>
        </div>
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${file.name}`}
          title="Remove"
          className="rounded-md p-2 text-foreground-muted transition-colors hover:bg-surface hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
        >
          <X className="size-4" />
        </button>
      </div>
    </div>
  )
}
