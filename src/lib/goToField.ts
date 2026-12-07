/** Scrolls to a form field, with its label and message, and puts the cursor in it. */
export function goToField(id: string) {
  const field = document.getElementById(id)
  if (!field) return
  field.focus({ preventScroll: true })
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ;(field.closest('[data-field]') ?? field).scrollIntoView({ block: 'center', behavior: still ? 'auto' : 'smooth' })
}
