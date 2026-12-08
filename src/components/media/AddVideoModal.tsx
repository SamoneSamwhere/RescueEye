import { useRef, useState } from 'react'
import { FileText, Upload, X } from 'lucide-react'
import { Modal, Button, OptionalSection } from '../ui'
import { DroneIllustration } from '../drones/DroneIllustration'
import { VideoDropzone } from './VideoDropzone'
import { cn } from '../../lib/cn'
import { API_IS_REMOTE } from '../../lib/directUpload'
import type { Drone } from '../../types/drone'

export interface AddVideoUpload {
  file: File
  droneId: string
  captions?: File
  /** This computer runs the API: skip the internet. */
  direct: boolean
}

export interface AddVideoModalProps {
  onClose: () => void
  /** A failed upload to correct: the form starts with what was filled in. */
  initial?: AddVideoUpload
  /** Why that upload failed. */
  error?: string
  /** Drones the clip can be attributed to. One must be chosen. */
  drones: Drone[]
  /** Clips already stored, used to warn when the chosen file looks like one of them. */
  existingClips?: Array<{ name: string; sizeBytes: number }>
  /** Hands the upload over; it runs in the background (features/media/MediaUploadsProvider). */
  onUpload: (upload: AddVideoUpload) => void
}

/** From about this size an upload over the internet takes long enough to mention. */
const SLOW_UPLOAD_BYTES = 50_000_000

const isFlightLog = (file: File) => /\.srt$/i.test(file.name)
// Some systems give no type for .mkv and the like, so the name counts too.
const isVideo = (file: File) => file.type.startsWith('video/') || /\.(mp4|mov|m4v|mkv|avi|webm)$/i.test(file.name)

/**
 * Adds footage to the media library. It can be filed under an incident
 * afterwards, from its row in the library.
 *
 * Where it was filmed comes from the video itself: the API reads the drone's
 * flight log (DJI writes one into the video, or as an .SRT file beside it with
 * Video Captions on) or a phone's GPS tag. A video with neither is stored with
 * its location unknown.
 *
 * Mount it only while open, so each opening starts from a fresh form.
 */
export function AddVideoModal({
  onClose,
  initial,
  error,
  drones,
  existingClips = [],
  onUpload,
}: AddVideoModalProps) {
  const captionsRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(initial?.file ?? null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [captions, setCaptions] = useState<File | null>(initial?.captions ?? null)
  // An upload that failed may well need the flight log, so it is in view when correcting one.
  const [showLog, setShowLog] = useState(!!initial)
  // With one drone there is nothing to choose.
  const [droneId, setDroneId] = useState<string>(initial?.droneId ?? (drones.length === 1 ? drones[0].id : ''))

  const isDuplicate = file ? existingClips.some((c) => c.name === file.name && c.sizeBytes === file.size) : false
  const slowUpload = API_IS_REMOTE && !!file && file.size > SLOW_UPLOAD_BYTES
  const ready = !!file && !!droneId

  /** DJI saves the flight log next to the video, so the two can be dropped together. */
  function takeFiles(files: File[]) {
    if (files.length === 0) return
    const video = files.find(isVideo)
    const log = files.find(isFlightLog)
    if (video) setFile(video)
    if (log) {
      setCaptions(log)
      setShowLog(true)
    }
    setFileError(video || log ? null : 'That is not a video. Choose an MP4 or MOV file.')
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Upload Video"
      className="max-w-xl"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!ready}
            onClick={() =>
              file &&
              onUpload({
                file,
                droneId,
                captions: captions ?? undefined,
                direct: false,
              })
            }
          >
            <Upload className="size-4" />
            {isDuplicate ? 'Upload anyway' : 'Upload'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5 py-1">
        {error ? (
          <p role="alert" className="rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-sm text-danger-fg">
            {error}
          </p>
        ) : null}

        <div className="flex flex-col gap-2">
          <VideoDropzone file={file} error={fileError} onFiles={takeFiles} onRemove={() => setFile(null)} />
          {slowUpload && file ? (
            <p className="text-xs text-foreground-secondary">
              This is a big video, so it may take several minutes. You can keep using RescueEye; just don't close or
              reload this tab.
            </p>
          ) : null}
          {isDuplicate ? (
            <p className="rounded-md border border-warning-border bg-warning-bg px-3 py-2 text-sm text-warning-fg">
              This video is already in the library or being uploaded. Uploading it again will store a second copy.
            </p>
          ) : null}
        </div>

        <fieldset className="min-w-0">
          <legend className="mb-2 text-sm font-semibold text-foreground">Which drone recorded it?</legend>
          {drones.length === 0 ? (
            <p className="rounded-lg border border-border-strong bg-surface-secondary px-4 py-3 text-sm text-foreground-secondary">
              You have no drones yet. Add one on the Drones page first.
            </p>
          ) : (
            // Padded so the focus ring of a card at the edge is not cut off by the scrolling.
            <div className="-m-1 grid max-h-44 grid-cols-2 gap-2 overflow-y-auto p-1 sm:grid-cols-3">
              {drones.map((drone) => {
                const selected = drone.id === droneId
                return (
                  <label
                    key={drone.id}
                    className={cn(
                      'flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2.5 transition-colors has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-focus',
                      selected
                        ? 'border-accent bg-accent-subtle'
                        : 'border-border-strong bg-surface-secondary hover:border-foreground-muted',
                    )}
                  >
                    <input
                      type="radio"
                      name="video-drone"
                      value={drone.id}
                      checked={selected}
                      onChange={() => setDroneId(drone.id)}
                      className="sr-only"
                    />
                    <DroneIllustration active={selected} className="h-9 w-11 shrink-0" />
                    <span className="min-w-0 truncate text-sm font-medium text-foreground" title={drone.name}>
                      {drone.name}
                    </span>
                  </label>
                )
              })}
            </div>
          )}
        </fieldset>

        <div className="overflow-hidden rounded-xl border border-border-strong bg-surface-secondary">
          <OptionalSection id="video-flight-log" title="DJI flight log" open={showLog} onOpenChange={setShowLog}>
            <div className="flex flex-col gap-3">
              <p className="text-sm text-foreground-secondary">
                Only needed if your video has no GPS. Original DJI Neo and Neo 2 videos already have it. It is the .SRT
                file saved next to the video when Video Captions is on in DJI Fly.
              </p>
              <input
                ref={captionsRef}
                type="file"
                accept=".srt,text/plain"
                className="hidden"
                onChange={(event) => {
                  setCaptions(event.target.files?.[0] ?? null)
                  event.target.value = ''
                }}
              />
              {captions ? (
                <div className="flex items-center gap-2 rounded-md border border-border-strong bg-surface px-3 py-2">
                  <FileText className="size-4 shrink-0 text-accent" />
                  <span className="min-w-0 flex-1 truncate text-sm text-foreground">{captions.name}</span>
                  <button
                    type="button"
                    onClick={() => setCaptions(null)}
                    aria-label={`Remove ${captions.name}`}
                    className="rounded-sm text-foreground-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                  >
                    <X className="size-4" />
                  </button>
                </div>
              ) : (
                <Button variant="outline" className="self-start" onClick={() => captionsRef.current?.click()}>
                  <FileText className="size-4" />
                  Choose .SRT file
                </Button>
              )}
            </div>
          </OptionalSection>
        </div>
      </div>
    </Modal>
  )
}
