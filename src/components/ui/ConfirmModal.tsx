import { useState } from 'react'
import type { ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from './Button'
import { FormError } from './FormError'
import { Modal } from './Modal'

interface ConfirmModalProps {
  title: string
  children: ReactNode
  confirmLabel: string
  /** Red button, for something that takes access away. */
  danger?: boolean
  /** Does the thing. False means it failed: the window stays open and says so. */
  onConfirm: () => Promise<boolean>
  onClose: () => void
}

/** "Are you sure?" before an action. Render it only while it is needed. */
export function ConfirmModal({ title, children, confirmLabel, danger = false, onConfirm, onClose }: ConfirmModalProps) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  const close = () => {
    if (!busy) onClose()
  }

  async function confirm() {
    setBusy(true)
    setFailed(false)
    const ok = await onConfirm().catch(() => false)
    setBusy(false)
    if (ok) onClose()
    else setFailed(true)
  }

  return (
    <Modal
      open
      onClose={close}
      title={title}
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} onClick={confirm} disabled={busy}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : null}
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {children}
        {failed ? <FormError message="That didn't work. Please try again." /> : null}
      </div>
    </Modal>
  )
}
