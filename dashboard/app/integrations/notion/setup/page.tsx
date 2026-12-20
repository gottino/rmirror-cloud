import { redirect } from 'next/navigation';
import { setupRedirect } from '@/lib/setupRedirect';

// Links in emails already sent and bookmarks still land here.
export default async function NotionSetupPage({ searchParams }: { searchParams: Promise<{ type?: string | string[] }> }) {
  redirect(setupRedirect(await searchParams));
}
