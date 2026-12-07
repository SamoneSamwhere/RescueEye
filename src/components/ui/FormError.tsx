import { AlertCircle } from 'lucide-react'

/** A problem with the whole form, such as the server being unreachable. */
export function FormError({ message }: { message: string }) {
  return (
    <p role="alert" className="flex items-start gap-2 rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-sm text-danger-fg">
      <AlertCircle className="mt-px size-4 shrink-0" />
      {message}
    </p>
  )
}
