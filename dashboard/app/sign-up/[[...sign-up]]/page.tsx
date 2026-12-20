'use client';

import { SignUp } from '@clerk/nextjs';
import Link from 'next/link';
import { Wordmark } from '@/components/Wordmark';

export default function SignUpPage() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-4 py-10">
      <div className="text-center">
        <div className="mb-8">
          <Wordmark className="mb-6 text-foreground" />
          <h1 className="font-display text-3xl font-bold mb-2 text-foreground">
            Join rMirror
          </h1>
          <div className="inline-block px-2 py-0.5 rounded text-xs font-medium mb-2 bg-primary text-primary-foreground">
            Beta
          </div>
          <p className="text-muted-foreground">
            Your reMarkable notebooks, searchable everywhere
          </p>
        </div>
        <SignUp
          appearance={{
            elements: {
              rootBox: 'mx-auto',
              card: 'shadow-none',
            },
          }}
        />
        <p className="mt-6 text-center text-sm max-w-sm mx-auto text-muted-foreground">
          By creating an account, you agree to our{' '}
          <Link href="/legal/terms" className="underline hover:opacity-80 text-primary">
            Terms of Service
          </Link>{' '}
          and{' '}
          <Link href="/legal/privacy" className="underline hover:opacity-80 text-primary">
            Privacy Policy
          </Link>.
        </p>
      </div>
    </div>
  );
}
