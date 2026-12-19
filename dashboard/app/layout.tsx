import type { Metadata } from "next";
import { ClerkProvider } from '@clerk/nextjs'
import Script from 'next/script'
import { AnalyticsIdentify } from '@/components/AnalyticsIdentify'
import { QuotaProvider } from '@/lib/quota-context'
import tokens from "@/design/tokens.json";
import "./tokens.css";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL('https://rmirror.io'),
  title: "rMirror Dashboard",
  description: "View your transcribed reMarkable notebooks",
  icons: { icon: "/rm-icon.png" },
};

// Clerk components styled with the design tokens (design/tokens.json).
// `colorPrimary` needs a literal value: it is terracotta-deep.
// Clerk needs a literal colour, so read the primary's value from the tokens.
const clerkPrimary = tokens.color.tokens.find((token) => token.name === 'terracotta-deep')!.value;

const clerkAppearance = {
  variables: {
    // Primary color affects buttons, links, focus rings, avatar background
    colorPrimary: clerkPrimary,
  },
  elements: {
    // Card styling
    card: 'bg-card shadow-lg border border-border',
    // Text colors
    headerTitle: 'text-foreground',
    headerSubtitle: 'text-muted-foreground',
    // Social buttons
    socialButtonsBlockButton: 'border-input hover:bg-muted',
    socialButtonsBlockButtonText: 'text-foreground',
    // Dividers
    dividerLine: 'bg-border',
    dividerText: 'text-muted-foreground',
    // Form fields
    formFieldLabel: 'text-foreground',
    formFieldInput: 'border-input focus:border-primary focus:ring-primary',
    // Primary button
    formButtonPrimary: 'bg-primary hover:bg-primary-hover',
    // Links
    footerActionLink: 'text-primary hover:text-primary-hover',
    identityPreviewEditButton: 'text-primary',
    // User button popover
    userButtonPopoverCard: 'border border-border',
    userButtonPopoverActionButton: 'hover:bg-muted',
    userButtonPopoverActionButtonText: 'text-foreground',
    userButtonPopoverFooter: 'border-t border-border',
    // Hide Clerk's built-in "Delete Account" — our Settings page handles deletion properly
    userProfileSection__danger: 'hidden',
    // User profile modal
    modalContent: 'bg-card',
    navbarButton: 'text-foreground hover:bg-muted',
    navbarButtonIcon: 'text-muted-foreground',
    profileSectionPrimaryButton: 'text-primary',
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <ClerkProvider appearance={clerkAppearance}>
      <html lang="en">
        <body className="antialiased">
          <QuotaProvider>
            {children}
          </QuotaProvider>
          <AnalyticsIdentify />
          {process.env.NEXT_PUBLIC_UMAMI_WEBSITE_ID && (
            <Script
              async
              src={`${process.env.NEXT_PUBLIC_UMAMI_URL}/script.js`}
              data-website-id={process.env.NEXT_PUBLIC_UMAMI_WEBSITE_ID}
              strategy="afterInteractive"
            />
          )}
        </body>
      </html>
    </ClerkProvider>
  );
}
