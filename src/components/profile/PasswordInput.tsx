import { forwardRef, useState } from 'react'
import type { ComponentProps } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Input } from '../ui/Input'
import { cn } from '../../lib/cn'

/** A password box with a button to show what was typed. */
interface PasswordInputProps extends Omit<ComponentProps<typeof Input>, 'type' | 'ref'> {
  icon?: LucideIcon
}

export const PasswordInput = forwardRef<HTMLInputElement, PasswordInputProps>(
  ({ icon: Icon, className, ...props }, ref) => {
    const [visible, setVisible] = useState(false)
    const VisibilityIcon = visible ? EyeOff : Eye
    return (
      <div className="relative">
        {Icon ? (
          <Icon
            className="pointer-events-none absolute left-2.5 top-1/2 z-10 size-4 -translate-y-1/2 text-foreground-muted"
            aria-hidden="true"
          />
        ) : null}
        <Input
          ref={ref}
          {...props}
          type={visible ? 'text' : 'password'}
          className={cn('!pr-11 [&::-ms-reveal]:hidden', Icon && 'pl-8', className)}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? 'Hide password' : 'Show password'}
          aria-controls={props.id}
          className="absolute inset-y-0 right-0 flex w-10 cursor-pointer items-center justify-center rounded-md text-foreground-muted transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
        >
          <VisibilityIcon className="size-4" />
        </button>
      </div>
    )
  },
)
PasswordInput.displayName = 'PasswordInput'
