import { AlertCircle } from 'lucide-react'

/** A problem with the whole form, such as the server being unreachable. Give it an id to scroll to it (useFieldErrors). */
export function FormError({ message, id }: { message: string; id?: string }) {
  return (
    <p
      id={id}
      tabIndex={id ? -1 : undefined}
      role="alert"
      className="flex items-start gap-2 rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-sm text-danger-fg focus:outline-none"
    >
      <AlertCircle className="mt-px size-4 shrink-0" />
      {message}
    </p>
  )
}
