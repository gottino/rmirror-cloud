'use client';

import { useAuth } from '@clerk/nextjs';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { Landing } from '@/components/landing/Landing';

export default function LandingPage() {
  return (
    <Suspense>
      <LandingPageInner />
    </Suspense>
  );
}

function LandingPageInner() {
  const { isSignedIn } = useAuth();
  const searchParams = useSearchParams();
  const [showDeletedBanner, setShowDeletedBanner] = useState(false);

  // After account deletion the app lands here with ?deleted=true
  useEffect(() => {
    if (searchParams.get('deleted') !== 'true') return;
    setShowDeletedBanner(true);
    window.history.replaceState({}, '', '/');
    const timer = setTimeout(() => setShowDeletedBanner(false), 8000);
    return () => clearTimeout(timer);
  }, [searchParams]);

  return (
    <>
      {showDeletedBanner && (
        <div
          role="status"
          className="fixed left-1/2 top-4 z-50 flex -translate-x-1/2 items-center gap-3 rounded-control border border-border bg-card px-5 py-3 text-body-sm shadow-modal"
        >
          Your account has been deleted. All your data has been removed.
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => setShowDeletedBanner(false)}
            className="text-muted-foreground hover:text-foreground"
          >
            &times;
          </button>
        </div>
      )}
      <Landing signedIn={!!isSignedIn} />
    </>
  );
}
