import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'md' | 'sm';

const base =
  'inline-flex items-center justify-center gap-2 rounded-control border font-medium ' +
  'transition-colors disabled:cursor-not-allowed disabled:border-transparent ' +
  'disabled:bg-disabled-bg disabled:text-disabled-text [&_svg]:h-4 [&_svg]:w-4 [&_svg]:shrink-0';

const variants: Record<ButtonVariant, string> = {
  primary: 'border-transparent bg-primary text-primary-foreground enabled:hover:bg-primary-hover',
  secondary: 'border-input bg-card text-foreground enabled:hover:bg-muted',
  ghost: 'border-transparent bg-transparent text-foreground enabled:hover:bg-muted',
  danger: 'border-transparent bg-destructive text-destructive-foreground enabled:hover:brightness-90',
};

const sizes: Record<ButtonSize, string> = {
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
