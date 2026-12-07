import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { cn } from '../../lib/cn'

interface ModalProps {
  open: boolean
  onClose: () => void
  title: string
  /** A small line under the title. */
  description?: ReactNode
  children: ReactNode
  /** Stays in place under the body, which scrolls when the window is too short for it. */
  footer?: ReactNode
  /** Off while something layered on top (a document viewer) owns the Escape key. */
  closeOnEscape?: boolean
  className?: string
}

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  closeOnEscape = true,
  className,
}: ModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null)
  // Read through a ref so a parent passing a fresh onClose each render does not
  // re-run the effect below — that re-run refocuses the dialog and, for a form
  // inside, knocks focus out of the field being typed in after every keystroke.
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  })

  useEffect(() => {
    if (!open || !closeOnEscape) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [open, closeOnEscape])

  useEffect(() => {
    if (!open) return
    // Move keyboard focus into the dialog and stop the page from scrolling behind it.
    dialogRef.current?.focus()
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    return () => {
      document.body.style.overflow = previousOverflow
    }
  }, [open])

  if (!open) return null

  const portalTarget = document.querySelector<HTMLElement>('[data-theme]') ?? document.body

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-surface-inverse/50 p-4 backdrop-blur-sm motion-safe:animate-fade-in"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={cn(
          'flex max-h-full w-full flex-col rounded-lg border border-border bg-surface shadow-modal focus:outline-none motion-safe:animate-pop-in',
          // cn() does not resolve conflicting utilities, so the default width only applies when the caller gave none.
          !className?.includes('max-w-') && 'max-w-md',
          className,
        )}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-3">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-foreground">{title}</h2>
            {description ? <div className="mt-0.5 text-xs text-foreground-muted">{description}</div> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded-sm p-1 text-foreground-muted transition-colors hover:bg-surface-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            <X className="size-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 text-sm text-foreground">{children}</div>
        {footer ? (
          <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border px-4 py-3">{footer}</div>
        ) : null}
      </div>
    </div>,
    portalTarget,
  )
}
