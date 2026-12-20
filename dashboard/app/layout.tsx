import type { Metadata } from "next";
import { Bricolage_Grotesque, Hanken_Grotesk } from "next/font/google";
import { ClerkProvider } from '@clerk/nextjs'
import Script from 'next/script'
import { AnalyticsIdentify } from '@/components/AnalyticsIdentify'
import { QuotaProvider } from '@/lib/quota-context'
import tokens from "@/design/tokens.json";
import "./tokens.css";
import "./globals.css";

const bricolage = Bricolage_Grotesque({
  subsets: ["latin"],
  weight: ["500", "700"],
  display: "swap",
  variable: "--font-bricolage",
});

const hanken = Hanken_Grotesk({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
  variable: "--font-hanken",
});

export const metadata: Metadata = {
  metadataBase: new URL('https://rmirror.io'),
  title: "rMirror Dashboard",
  description: "View your transcribed reMarkable notebooks",
  icons: { icon: "/rm-icon.png" },
};

// Clerk components styled with the design tokens (design/tokens.json).
// Clerk needs a literal colour, so read the primary's (ink) value from the tokens.
const clerkPrimary = tokens.color.tokens.find((token) => token.name === 'primary')!.value;

const clerkAppearance = {
  variables: {
    // Primary color affects buttons, links, focus rings, avatar background
    colorPrimary: clerkPrimary,
  },
  elements: {
    // Card styling
    card: 'bg-card shadow-none border border-border',
    headerTitle: 'font-display text-foreground',
    // Text colors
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
    formButtonPrimary: 'bg-primary text-primary-foreground shadow-none hover:bg-primary-hover',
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
      <html lang="en" className={`${bricolage.variable} ${hanken.variable}`}>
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
