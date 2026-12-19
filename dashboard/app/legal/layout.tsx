import Link from 'next/link';
import Image from 'next/image';

export default function LegalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen flex flex-col bg-background">
      {/* Header */}
      <header className="border-b border-border bg-card">
        <div className="max-w-3xl mx-auto px-6 py-4 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2">
            <Image src="/landing-logo.png" alt="rMirror" width={28} height={28} />
            <span
              className="font-semibold text-foreground text-[1.1rem]"
            >
              rMirror Cloud
            </span>
          </Link>
          <nav className="flex gap-6 text-body-sm">
            <Link
              href="/legal/terms"
              className="transition-colors hover:opacity-70 text-muted-foreground"
            >
              Terms
            </Link>
            <Link
              href="/legal/privacy"
              className="transition-colors hover:opacity-70 text-muted-foreground"
            >
              Privacy
            </Link>
          </nav>
        </div>
      </header>

      {/* Content */}
      <main className="flex-1">
        <div className="max-w-3xl mx-auto px-6 py-12">
          {children}
        </div>
      </main>

      {/* Footer */}
      <footer className="border-t py-8 border-border bg-muted">
        <div className="max-w-3xl mx-auto px-6 flex flex-col sm:flex-row justify-between items-center gap-4">
          <p className="text-sm text-muted-foreground">
            &copy; 2026 rMirror Cloud
          </p>
          <div className="flex gap-6 text-sm">
            <Link
              href="/legal/terms"
              className="transition-colors hover:opacity-70 text-muted-foreground"
            >
              Terms of Service
            </Link>
            <Link
              href="/legal/privacy"
              className="transition-colors hover:opacity-70 text-muted-foreground"
            >
              Privacy Policy
            </Link>
            <a
              href="mailto:support@rmirror.io"
              className="transition-colors hover:opacity-70 text-muted-foreground"
            >
              Contact
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
