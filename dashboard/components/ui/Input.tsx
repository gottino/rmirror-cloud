'use client';

import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  /** Visible label. A placeholder is an example, never the label. */
  label: ReactNode;
  /** Helper text below the field. */
  help?: ReactNode;
  /** Error message: says how to fix it. Replaces `help` and marks the field invalid. */
  error?: ReactNode;
  /** Class for the wrapping element. `className` goes to the `<input>`. */
  wrapperClassName?: string;
}

/** A single-line text field with its label, help and error text. */
export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { label, help, error, id, className, wrapperClassName, ...props },
  ref,
) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const messageId = `${inputId}-message`;
  const message = error ?? help;

  return (
    <div className={cn('flex flex-col gap-1', wrapperClassName)}>
      <label htmlFor={inputId} className="text-sm font-medium text-foreground">
        {label}
      </label>
      <input
        ref={ref}
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={message ? messageId : undefined}
        className={cn(
          'rounded-control border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground',
          'focus:ring-1 focus:ring-ring',
          'disabled:cursor-not-allowed disabled:bg-disabled-bg disabled:text-disabled-text',
          error ? 'border-destructive' : 'border-input',
          className,
        )}
        {...props}
      />
      {message && (
        <p id={messageId} className={cn('text-caption', error ? 'text-destructive' : 'text-muted-foreground')}>
          {message}
        </p>
      )}
    </div>
  );
});
