/**
 * The password rule, shared by sign-up, staff creation and password change.
 * The API checks the same rule (api/services/auth.py password_problem).
 */
export const PASSWORD_HINT = 'At least 8 characters, with a letter and a number.'

/** Why `password` is not acceptable, or null when it is. */
export function passwordProblem(password: string, email?: string): string | null {
  if (password.length < 8) return 'Password must be at least 8 characters.'
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return 'Password must contain at least one letter and one number.'
  }
  if (email && password.trim().toLowerCase() === email.trim().toLowerCase()) {
    return 'Password cannot be the same as the email address.'
  }
  return null
}
