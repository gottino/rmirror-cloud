import Link from 'next/link';
import { Wordmark } from '@/components/Wordmark';

export default function LegalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-dvh flex flex-col bg-background">
      {/* Header */}
      <header className="border-b border-border">
        <div className="max-w-3xl mx-auto px-6 py-4 flex items-center justify-between">
          <Link href="/" className="text-foreground">
            <Wordmark />
          </Link>
          <nav className="flex gap-6 text-body-sm">
            <Link
              href="/legal/terms"
              className="transition-colors text-muted-foreground hover:text-foreground"
            >
              Terms
            </Link>
            <Link
              href="/legal/privacy"
              className="transition-colors text-muted-foreground hover:text-foreground"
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
      <footer className="border-t border-border py-8">
        <div className="max-w-3xl mx-auto px-6 flex flex-col sm:flex-row justify-between items-center gap-4">
          <p className="text-sm text-muted-foreground">
            &copy; 2026 rMirror Cloud
          </p>
          <div className="flex gap-6 text-sm">
            <Link
              href="/legal/terms"
              className="transition-colors text-muted-foreground hover:text-foreground"
            >
              Terms of Service
            </Link>
            <Link
              href="/legal/privacy"
              className="transition-colors text-muted-foreground hover:text-foreground"
            >
              Privacy Policy
            </Link>
            <a
              href="mailto:support@rmirror.io"
              className="transition-colors text-muted-foreground hover:text-foreground"
            >
              Contact
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
