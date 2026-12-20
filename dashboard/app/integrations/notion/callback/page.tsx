'use client';

import { Suspense } from 'react';
import { notionOAuthCallback } from '@/lib/api';
import { OAuthCallback } from '../../OAuthCallback';

export default function NotionCallbackPage() {
  return (
    <Suspense fallback={null}>
      <OAuthCallback service="notion" exchange={notionOAuthCallback} />
    </Suspense>
  );
}
