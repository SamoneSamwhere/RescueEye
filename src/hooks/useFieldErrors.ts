import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { goToField } from '../lib/goToField'

/** What is wrong with a form: the id of each field with a problem, and its message, top to bottom. */
export type FieldErrors = Record<string, string>

/**
 * Field-by-field errors for a form. Showing errors also scrolls to the first
 * one and focuses it, so nobody has to hunt for what to fix in a long form.
 * A problem with the form as a whole uses the id of its FormError banner.
 */
export function useFieldErrors() {
  const [errors, setErrors] = useState<FieldErrors>({})
  // A new object each time, so failing twice on the same field goes back to it twice.
  const [jump, setJump] = useState<{ id: string } | null>(null)

  // After the render, so the message (or the form step it is on) is already there.
  useEffect(() => {
    if (jump) goToField(jump.id)
  }, [jump])

  /** Replaces the errors. Returns true when there were any. */
  const showErrors = useCallback((next: FieldErrors) => {
    setErrors(next)
    const first = Object.keys(next)[0]
    if (first) setJump({ id: first })
    return !!first
  }, [])

  const clearErrors = useCallback((...ids: string[]) => {
    setErrors((prev) =>
      ids.some((id) => id in prev) ? Object.fromEntries(Object.entries(prev).filter(([id]) => !ids.includes(id))) : prev,
    )
  }, [])

  /** For the form's onChange: a field's message goes away once it is edited. */
  const clearOnChange = useCallback(
    (event: FormEvent<HTMLElement>) => clearErrors((event.target as HTMLElement).id),
    [clearErrors],
  )

  return { errors, showErrors, clearErrors, clearOnChange }
}
