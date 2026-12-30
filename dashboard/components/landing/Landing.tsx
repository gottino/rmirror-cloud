'use client';

import './landing.css';
import Link from 'next/link';
import { Caveat } from 'next/font/google';
import type { ReactNode } from 'react';
import { Wordmark } from '@/components/Wordmark';
import { buttonClasses } from '@/components/ui/Button';
import { cn } from '@/lib/cn';
import { Reveal } from './Reveal';
import { StepFind, StepInstall, StepWrite } from './steps';
import { FlowShot, HeroShot, SearchShot, StreamShot, TodoShot } from './shots';

// Only for the handwritten page in the hero shot
const hand = Caveat({ subsets: ['latin'], weight: ['500'], variable: '--font-hand', display: 'swap' });

const GITHUB = 'https://github.com/gottino/rmirror-cloud';
const wrap = 'mx-auto w-full max-w-[1320px] px-6 sm:px-10';
const h2 = 'font-display text-[clamp(1.9rem,3.6vw,2.75rem)] font-bold leading-[1.08] tracking-[-0.025em]';
const lead = 'mt-5 max-w-[46ch] text-[17px] leading-relaxed text-muted-foreground';

function Chapter({ title, children, shot, flip = false }: { title: string; children: ReactNode; shot: ReactNode; flip?: boolean }) {
  return (
    <Reveal className="grid items-center gap-10 lg:grid-cols-12 lg:gap-14">
      <div className={cn('lg:col-span-5', flip && 'lg:order-2')}>
        <h2 className={h2}>{title}</h2>
        <p className={lead}>{children}</p>
      </div>
      <div className={cn('lg:col-span-7', flip && 'lg:order-1')}>{shot}</div>
    </Reveal>
  );
}

/** The public landing page: why a daily reMarkable user wants rMirror, shown with live pieces of the product. */
export function Landing({ signedIn }: { signedIn: boolean }) {
  const start = signedIn
    ? { href: '/dashboard', label: 'Open rMirror' }
    : { href: '/sign-up', label: 'Start free' };

  return (
    <div className={cn(hand.variable, 'min-h-screen overflow-x-clip bg-background text-foreground')}>
      <header className="sticky top-0 z-40 border-b border-border bg-background">
        <div className={cn(wrap, 'flex h-16 items-center justify-between gap-6')}>
          <Link href="/" aria-label="rMirror, home"><Wordmark /></Link>
          <nav aria-label="Main" className="flex items-center gap-5 text-body-sm sm:gap-7">
            <a href="#how" className="hidden text-muted-foreground hover:text-foreground sm:inline">How it works</a>
            <a href="#plans" className="hidden text-muted-foreground hover:text-foreground sm:inline">Plans</a>
            {!signedIn && <Link href="/sign-in" className="text-muted-foreground hover:text-foreground">Sign in</Link>}
            <Link href={start.href} className={buttonClasses('primary', 'md')}>{start.label}</Link>
          </nav>
        </div>
      </header>

      <main>
        <section className={cn(wrap, 'grid items-center gap-14 pb-20 pt-14 sm:pt-20 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:gap-12 lg:pb-24 lg:pt-16')}>
          <div>
            <h1 className="font-display text-[clamp(2.5rem,4.6vw,4.25rem)] font-bold leading-[0.98] tracking-[-0.035em]">
              <span className="block lg:whitespace-nowrap">Think on paper.</span>
              <span className="block lg:whitespace-nowrap">Pick it up anywhere.</span>
            </h1>
            <p className="mt-7 max-w-[50ch] text-[18px] leading-relaxed text-muted-foreground">
              rMirror reads what you write on your reMarkable and turns it into text you can search, copy and
              send to Notion, Obsidian and Todoist. You keep writing by hand. Nothing else changes.
            </p>
            <div className="mt-9 flex flex-wrap items-center gap-x-6 gap-y-4">
              <Link href={start.href} className={buttonClasses('primary', 'lg')}>{start.label}</Link>
              <a href="#how" className="underline underline-offset-4 hover:text-muted-foreground">See how it works</a>
            </div>
            <p className="mt-5 text-body-sm text-muted-foreground">
              Free during the beta, with 200 pages transcribed a month. Needs the reMarkable desktop app on a Mac.
            </p>
          </div>
          <HeroShot />
        </section>

        <section className={cn(wrap, 'pb-24 lg:pb-32')}>
          <Reveal>
            <h2 className={h2}>Sent to the apps you already use.</h2>
            <p className={cn(lead, 'mb-10 max-w-[60ch]')}>
              Connect Notion, Obsidian or Todoist once. Notes arrive as proper pages, todos as tasks, and
              when you add to a page later, the note is updated instead of duplicated.
            </p>
            <FlowShot />
          </Reveal>
        </section>

        <section className="border-y border-border bg-muted">
          <Reveal className={cn(wrap, 'grid gap-10 py-20 lg:grid-cols-12 lg:py-28')}>
            <h2 className={cn(h2, 'lg:col-span-7')}>
              The tablet is the best place to think.{' '}
              <span className="text-muted-foreground">It was never meant to be the place your notes end up.</span>
            </h2>
            <div className="text-[19px] leading-snug lg:col-span-4 lg:col-start-9">
              <p className="text-muted-foreground">You fill pages every day. Then they stay there.</p>
              <ul className="mt-5 flex flex-col gap-4">
                <li>You can&rsquo;t search them.</li>
                <li>You can&rsquo;t paste them into what you&rsquo;re writing.</li>
                <li>The todo from Tuesday is still on page 14, waiting for you to leaf back to it.</li>
              </ul>
            </div>
          </Reveal>
        </section>

        <section className={cn(wrap, 'flex flex-col gap-24 py-24 lg:gap-36 lg:py-36')}>
          <Chapter title="Every page, as text you can read." shot={<StreamShot />}>
            A few moments after your tablet syncs, each page shows up transcribed. It is titled the way you
            titled it: the line you underlined, the date you wrote in the corner. The original page is one
            click away when you want it.
          </Chapter>
          <Chapter title="The todos you wrote down get done." shot={<TodoShot />} flip>
            A checkbox drawn on paper becomes a task in Todoist or Notion. Tick it there or in rMirror, and
            it is ticked in both.
          </Chapter>
          <Chapter title="Find the page you half remember." shot={<SearchShot />}>
            Search every notebook at once. Each result shows the sentence, the notebook and the date, and
            opens on the right page.
          </Chapter>
        </section>

        <section className="border-t border-border">
          <Reveal className={cn(wrap, 'grid gap-10 py-20 lg:grid-cols-12 lg:py-28')}>
            <div className="lg:col-span-6">
              <h2 className={h2}>Your tablet stays quiet.</h2>
              <p className={lead}>
                You bought a reMarkable for what it leaves out. rMirror adds nothing to it. It works from
                the sync your tablet already does, through a small app on your Mac.
              </p>
            </div>
            <ul className="flex flex-col divide-y divide-border border-y border-border text-[19px] leading-snug lg:col-span-5 lg:col-start-8 lg:self-center">
              <li className="py-4">Nothing is installed on the tablet.</li>
              <li className="py-4">No new buttons, no export, no share step.</li>
              <li className="py-4">No notifications. You write, and that&rsquo;s all.</li>
            </ul>
          </Reveal>
        </section>

        <section id="how" className="scroll-mt-16 border-t border-border">
          <Reveal className={cn(wrap, 'py-20 lg:py-28')}>
            <h2 className={h2}>Set up once, then forget it.</h2>
            <ol className="mt-12 grid gap-10 md:grid-cols-3 md:gap-12">
              {[
                { title: 'Install the Mac app', text: 'It sits in your menu bar and watches the folder the reMarkable desktop app already syncs to.', picture: <StepInstall /> },
                { title: 'Write as you always do', text: 'No export, no share sheet, no special notebook. When the tablet syncs, new pages are picked up.', picture: <StepWrite /> },
                { title: 'Find it where you work', text: 'Read and search in rMirror, or connect Notion, Obsidian and Todoist and never open it at all.', picture: <StepFind /> },
              ].map(({ title, text, picture }, index) => (
                <li key={title} className="border-t border-foreground pt-8">
                  <div className="mb-8">{picture}</div>
                  <span className="font-display text-[15px] font-medium text-muted-foreground">Step {index + 1}</span>
                  <h3 className="mt-2 font-display text-h3">{title}</h3>
                  <p className="mt-2 leading-relaxed text-muted-foreground">{text}</p>
                </li>
              ))}
            </ol>
            <p className="mt-10 text-caption text-muted-foreground">
              Notion, Obsidian and Todoist are trademarks of their owners. rMirror is not affiliated with or endorsed by them.
            </p>
          </Reveal>
        </section>

        <section id="plans" className="scroll-mt-16 border-t border-border bg-muted">
          <Reveal className={cn(wrap, 'py-20 lg:py-28')}>
            <h2 className={h2}>Free while it&rsquo;s in beta.</h2>
            <div className="mt-12 grid gap-6 md:grid-cols-2">
              <div className="flex flex-col rounded-card border border-foreground bg-card p-8">
                <h3 className="font-display text-h3">Beta</h3>
                <p className="mt-3 font-display text-[44px] font-bold leading-none tracking-[-0.02em]">
                  $0 <span className="font-sans text-body font-normal tracking-normal text-muted-foreground">a month</span>
                </p>
                <ul className="mt-6 flex flex-col gap-2 leading-relaxed">
                  <li>200 pages transcribed a month</li>
                  <li>Notion, Obsidian and Todoist</li>
                  <li>Search across every notebook</li>
                  <li>Export as Markdown or PDF</li>
                </ul>
                <Link href={start.href} className={cn(buttonClasses('primary', 'lg'), 'mt-8 self-start')}>{start.label}</Link>
              </div>
              <div className="flex flex-col rounded-card border border-border bg-card p-8">
                <h3 className="font-display text-h3">Pro <span className="font-sans text-body-sm font-normal text-muted-foreground">coming later</span></h3>
                <p className="mt-3 font-display text-[44px] font-bold leading-none tracking-[-0.02em]">
                  $9 <span className="font-sans text-body font-normal tracking-normal text-muted-foreground">a month</span>
                </p>
                <ul className="mt-6 flex flex-col gap-2 leading-relaxed">
                  <li>500 pages transcribed a month</li>
                  <li>Everything in Beta</li>
                  <li>Priority support</li>
                </ul>
              </div>
            </div>
            <p className="mt-8 max-w-[62ch] leading-relaxed text-muted-foreground">
              If you run out of pages, nothing is lost. New pages still sync and stay readable as originals,
              and they are transcribed when your month starts again.
            </p>
          </Reveal>
        </section>

        <section className={cn(wrap, 'py-24 text-center lg:py-36')}>
          <Reveal>
            <h2 className="font-display text-[clamp(2.2rem,5vw,3.75rem)] font-bold leading-[1.02] tracking-[-0.03em]">
              Keep thinking on paper. <span className="sm:block">Let the pages travel.</span>
            </h2>
            <Link href={start.href} className={cn(buttonClasses('primary', 'lg'), 'mt-9')}>{start.label}</Link>
          </Reveal>
        </section>
      </main>

      <footer className="border-t border-border">
        <div className={cn(wrap, 'flex flex-col gap-6 py-10 text-body-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between')}>
          <Wordmark className="text-foreground" />
          <nav aria-label="Footer" className="flex flex-wrap gap-x-6 gap-y-2">
            <a href={GITHUB} target="_blank" rel="noopener noreferrer" className="hover:text-foreground">Open source on GitHub</a>
            <a href={`${GITHUB}/blob/main/README.md`} target="_blank" rel="noopener noreferrer" className="hover:text-foreground">Documentation</a>
            <a href="mailto:support@rmirror.io" className="hover:text-foreground">Support</a>
            <Link href="/legal/terms" className="hover:text-foreground">Terms</Link>
            <Link href="/legal/privacy" className="hover:text-foreground">Privacy</Link>
          </nav>
        </div>
        <p className={cn(wrap, 'pb-10 text-caption text-muted-foreground')}>
          rMirror is an independent project and is not affiliated with reMarkable.
        </p>
      </footer>
    </div>
  );
}
