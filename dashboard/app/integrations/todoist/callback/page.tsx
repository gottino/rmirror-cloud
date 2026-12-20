'use client';

import { Suspense } from 'react';
import { todoistOAuthCallback } from '@/lib/api';
import { OAuthCallback } from '../../OAuthCallback';

export default function TodoistCallbackPage() {
  return (
    <Suspense fallback={null}>
      <OAuthCallback service="todoist" exchange={todoistOAuthCallback} />
    </Suspense>
  );
}
