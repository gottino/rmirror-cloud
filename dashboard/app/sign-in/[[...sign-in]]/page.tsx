import { SignIn } from '@clerk/nextjs';
import { Wordmark } from '@/components/Wordmark';

export default function Page() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-8 bg-background px-4 py-10">
      <Wordmark className="text-foreground" />
      <SignIn signUpUrl="/sign-up" />
    </div>
  );
}
