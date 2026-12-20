import Script from 'next/script';

/**
 * The self-hosted Umami tracker. `data-exclude-search` keeps the query string out of every page
 * view and event URL, so search text (?q=) and OAuth codes (?code=, ?state=) never reach the
 * analytics server. Nothing calls a manual page view; custom events (lib/analytics.ts) carry only
 * their own fields.
 */
export function UmamiScript() {
  const websiteId = process.env.NEXT_PUBLIC_UMAMI_WEBSITE_ID;
  if (!websiteId) return null;
  return (
    <Script
      async
      src={`${process.env.NEXT_PUBLIC_UMAMI_URL}/script.js`}
      data-website-id={websiteId}
      data-exclude-search="true"
      strategy="afterInteractive"
    />
  );
}
