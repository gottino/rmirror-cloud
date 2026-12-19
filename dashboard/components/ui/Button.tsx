import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-soft';
export type ButtonSize = 'lg' | 'md' | 'sm';

// Hover uses plain hover: so link-buttons get it too; the disabled: classes come
// later in Tailwind's order and win on a disabled button.
const base =
  'inline-flex items-center justify-center gap-2 rounded-control border font-medium ' +
  'transition-colors disabled:cursor-not-allowed disabled:border-transparent ' +
  'disabled:bg-disabled-bg disabled:text-disabled-text [&_svg]:h-4 [&_svg]:w-4 [&_svg]:shrink-0';

const variants: Record<ButtonVariant, string> = {
  primary: 'border-transparent bg-primary text-primary-foreground hover:bg-primary-hover',
  secondary: 'border-input bg-card text-foreground hover:bg-muted',
  ghost: 'border-transparent bg-transparent text-foreground hover:bg-muted',
  danger: 'border-transparent bg-destructive text-destructive-foreground enabled:hover:brightness-90',
  // A destructive action that sits among other actions (Disconnect, Remove).
  'danger-soft': 'border-transparent bg-destructive-light text-destructive-text hover:bg-destructive-lighter',
};

const sizes: Record<ButtonSize, string> = {
  // The one call to action of an empty or onboarding screen.
  lg: 'px-6 py-3 text-base [&_svg]:h-5 [&_svg]:w-5',
  md: 'px-4 py-2 text-sm',
  sm: 'px-3 py-1 text-xs',
};

/**
 * Class names of a button, for elements that look like one but are not a
 * `<button>` (a Next.js `<Link>`, an `<a download>`).
 */
export function buttonClasses(
  variant: ButtonVariant = 'secondary',
  size: ButtonSize = 'md',
  className?: string,
): string {
  return cn(base, variants[variant], sizes[size], className);
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** `primary`: the one main action of a screen. Default `secondary`. */
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', type = 'button', className, ...props },
  ref,
) {
  return <button ref={ref} type={type} className={buttonClasses(variant, size, className)} {...props} />;
});
