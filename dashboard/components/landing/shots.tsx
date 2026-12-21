'use client';

import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { SentTo } from '@/components/SentTo';
import { cn } from '@/lib/cn';

// The product shots of the landing page: small pieces of the real interface with
// invented notes, animated by landing.css. Each shot is one image to assistive tech.

/** Start `seconds` after the shot begins to play; `duration` only matters for handwriting. */
const at = (seconds: number, duration?: number) =>
  ({ '--d': `${seconds}s`, ...(duration ? { '--t': `${duration}s` } : {}) }) as CSSProperties;

const panel = 'rounded-card border border-border bg-card shadow-raised';

/** Two states in one place: `from` shows first, `to` replaces it `seconds` in. */
function Swap({ seconds, from, to, className }: { seconds: number; from: ReactNode; to: ReactNode; className?: string }) {
  return (
    <span className={cn('grid', className)}>
      <span className="lp-out col-start-1 row-start-1" style={at(seconds)}>{from}</span>
      <span className="lp-in col-start-1 row-start-1" style={at(seconds + 0.15)}>{to}</span>
    </span>
  );
}

function Box({ done = false }: { done?: boolean }) {
  // The outer span is as tall as one line of the text beside it, so the box centres on the first line at any size
  return (
    <span className="flex h-[1lh] shrink-0 items-center">
      <span
        className={cn(
          'flex h-[0.95em] w-[0.95em] items-center justify-center rounded-[4px] border',
          done ? 'border-foreground bg-foreground text-background' : 'border-input',
        )}
      >
        {done && <Check strokeWidth={3} className="h-[0.7em] w-[0.7em]" />}
      </span>
    </span>
  );
}

function Todo({ children, done = false }: { children: ReactNode; done?: boolean }) {
  return (
    <span className="flex items-start gap-2.5">
      <Box done={done} />
      <span className={cn(done && 'text-muted-foreground line-through')}>{children}</span>
    </span>
  );
}

function Arrow({ seconds }: { seconds: number }) {
  return (
    <svg
      viewBox="0 0 48 16"
      className="lp-in mx-auto h-4 w-12 shrink-0 text-input [rotate:90deg] lg:[rotate:0deg]"
      style={at(seconds)}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M2 8h42M38 3l6 5-6 5" />
    </svg>
  );
}

const NOTES = ['Fly out on a Tuesday', 'Ana knows a good café'];
const TODOS = ['Book the hotel', 'Renew my passport'];

/** The handwritten page on the tablet. Sized by its own width, so it reads the same at any scale. */
function HandPage({ written = false, className, style }: { written?: boolean; className?: string; style?: CSSProperties }) {
  // `written`: the page is already full; otherwise each line is written out in turn
  const w = (seconds: number, duration: number) => (written ? undefined : at(seconds, duration));
  const line = written ? '' : 'lp-write';
  return (
    // Proportions of the real tablet: 196.6 × 274.1 mm body, 4:3 screen, even bezels with a deeper one below
    <div className={cn('rounded-[2.4%/1.7%] border border-input bg-secondary px-[4.3%] pb-[13.2%] pt-[4.3%] shadow-raised [container-type:inline-size]', className)} style={style}>
      <div className="lp-hand relative aspect-[3/4] overflow-hidden whitespace-nowrap border border-input bg-card px-[8cqw] pt-[9cqw] text-[9.4cqw] leading-[1.5] text-foreground">
        {/* Only the looping hero page leaves; a written page stays */}
        <div className={written ? undefined : 'lp-late-out'} style={written ? undefined : at(12.4)}>
          <div className="flex items-baseline justify-between gap-3">
            <span className={cn(line, 'underline decoration-[1.5px] underline-offset-[5px]')} style={w(0.3, 0.7)}>Trip to Lisbon</span>
            <span className={cn(line, 'text-[7.6cqw]')} style={w(0.9, 0.4)}>21 Dec</span>
          </div>
          <p className={cn(line, 'mt-[6cqw]')} style={w(1.4, 0.7)}>– {NOTES[0]}</p>
          <p className={line} style={w(2.0, 0.8)}>– {NOTES[1]}</p>
          <p className={cn(line, 'mt-[5cqw] flex items-center gap-[3cqw]')} style={w(2.7, 0.8)}>
            <span className="h-[5.5cqw] w-[5.5cqw] shrink-0 -rotate-3 rounded-[2px] border-[1.5px] border-foreground" />
            {TODOS[0]}
          </p>
          <p className={cn(line, 'flex items-center gap-[3cqw]')} style={w(3.4, 0.8)}>
            <span className="h-[5.5cqw] w-[5.5cqw] shrink-0 rotate-2 rounded-[2px] border-[1.5px] border-foreground" />
            {TODOS[1]}
          </p>
        </div>
        {!written && (
          <span
            className="lp-scan pointer-events-none absolute inset-x-0 top-0 h-1/5 bg-gradient-to-b from-transparent via-secondary to-transparent mix-blend-multiply"
            style={at(4.2)}
          />
        )}
      </div>
    </div>
  );
}

/** The same page as rMirror shows it. `start`: when its lines begin to arrive. */
function Transcript({ start, sentAt, large = false, className, style }: { start: number; sentAt?: number; large?: boolean; className?: string; style?: CSSProperties }) {
  return (
    <div className={cn(panel, 'flex flex-col text-left', className)} style={style}>
      <p className="lp-in text-[13px] text-muted-foreground" style={at(start)}>Today, 10:42</p>
      <p className={cn('lp-in mt-1 font-display font-medium leading-tight tracking-[-0.01em]', large ? 'text-[30px]' : 'text-[24px]')} style={at(start + 0.15)}>
        <span className="text-muted-foreground">Travel · </span>Trip to Lisbon
      </p>
      <ul className={cn('flex flex-col leading-relaxed', large ? 'mt-7 gap-3 text-[18px]' : 'mt-4 gap-1.5 text-[15px]')}>
        <li className="lp-in" style={at(start + 0.4)}>{NOTES[0]}</li>
        <li className="lp-in" style={at(start + 0.55)}>{NOTES[1]}</li>
        <li className="lp-in mt-1.5" style={at(start + 0.75)}><Todo>{TODOS[0]}</Todo></li>
        <li className="lp-in" style={at(start + 0.9)}><Todo>{TODOS[1]}</Todo></li>
      </ul>
      {sentAt !== undefined && (
        <div className="mt-auto border-t border-border pt-4 text-[13px]">
          <Swap
            seconds={sentAt}
            from={<span className="text-muted-foreground">Sending to your apps</span>}
            to={<SentTo names={['Notion', 'Obsidian', 'Todoist']} variant="line" />}
          />
        </div>
      )}
    </div>
  );
}

const CYCLE_MS = 13500;

/**
 * Hero: one page, first as handwriting on the tablet, then as the transcript in its place.
 * Loops (each round remounts the shot); stays on the transcript when paused or with reduced motion.
 */
export function HeroShot() {
  const [run, setRun] = useState(0);
  const [paused, setPaused] = useState(false);
  const [canLoop, setCanLoop] = useState(false);

  useEffect(() => {
    setCanLoop(!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  }, []);
  useEffect(() => {
    if (!canLoop || paused) return;
    const id = setInterval(() => setRun((n) => n + 1), CYCLE_MS);
    return () => clearInterval(id);
  }, [canLoop, paused]);

  const toggle = () => {
    if (paused) setRun((n) => n + 1);
    setPaused(!paused);
  };

  return (
    <div className="mx-auto w-full max-w-[400px]">
      <div
        key={run}
        role="img"
        aria-label="A handwritten reMarkable page titled Trip to Lisbon turns into the same page as typed text in rMirror, sent to Notion, Obsidian and Todoist."
        className={cn('lp-play', (paused || !canLoop) && 'lp-hold')}
      >
        <div className="relative">
          {/* The tablet leaves once the card covers it, or its square corners show behind the card's round ones */}
          <HandPage className="lp-out" style={at(5.2)} />
          {/* The transcript takes the tablet's place, then gives it back for the next round */}
          <div className="lp-late-out absolute inset-0" style={at(11.6)}>
            <Transcript large start={5.0} sentAt={7.0} className="lp-in h-full p-7 shadow-modal sm:p-8" style={at(4.8)} />
          </div>
        </div>
        <p className="mt-4 text-center text-[13px] text-muted-foreground">
          <Swap seconds={4.8} from="On your reMarkable" to="In rMirror, a moment later" />
        </p>
      </div>
      {canLoop && (
        <p className="mt-1 text-center">
          <button
            type="button"
            onClick={toggle}
            className="text-[13px] text-muted-foreground underline underline-offset-[3px] hover:text-foreground"
          >
            {paused ? 'Play' : 'Pause'}
          </button>
        </p>
      )}
    </div>
  );
}

/** The whole trip: page, transcript, then notes one way and todos another. */
export function FlowShot() {
  const status = (seconds: number, done: string) => (
    <Swap
      seconds={seconds}
      className="shrink-0 text-right text-[13px]"
      from={<span className="text-muted-foreground">Sending</span>}
      to={<span className="font-semibold text-status-sent">{done}</span>}
    />
  );
  return (
    <div
      role="img"
      aria-label="The handwritten Trip to Lisbon page becomes a transcript. Its notes arrive as a page in Notion and a Markdown note in Obsidian; its two todos arrive as tasks in Todoist."
      className="grid items-center gap-6 rounded-[28px] border border-border bg-muted px-5 py-8 sm:px-8 lg:grid-cols-[minmax(0,0.72fr)_auto_minmax(0,0.9fr)_minmax(0,1.3fr)] lg:gap-6 lg:px-12 lg:py-14"
    >
      <div className="mx-auto w-full max-w-[280px]">
        <p className="mb-3 text-[13px] text-muted-foreground">On your reMarkable</p>
        <HandPage written />
      </div>
      <Arrow seconds={0.3} />
      <div>
        <p className="lp-in mb-3 text-[13px] text-muted-foreground" style={at(0.5)}>In rMirror</p>
        <Transcript start={0.5} className="p-6" />
      </div>

      <div className="grid items-center gap-x-5 gap-y-5 lg:grid-cols-[auto_minmax(0,1fr)]">
        <Arrow seconds={1.7} />
        <div className="lp-in grid gap-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2" style={at(1.9)}>
          <p className="text-[13px] text-muted-foreground sm:col-span-2 lg:col-span-1 xl:col-span-2">Notes</p>
          <div className={cn(panel, 'p-4 text-left')}>
            <p className="flex items-baseline justify-between gap-3 text-[13px] text-muted-foreground">Notion {status(2.6, 'Sent')}</p>
            <p className="mt-2 font-display text-[17px] font-medium leading-tight">Trip to Lisbon</p>
            <dl className="mt-2 grid grid-cols-[4.2rem_1fr] gap-y-0.5 text-[12px]">
              <dt className="text-muted-foreground">Notebook</dt><dd>Travel</dd>
              <dt className="text-muted-foreground">Written</dt><dd>21 Dec</dd>
            </dl>
            <p className="mt-2 border-t border-border pt-2 text-[13px] leading-snug">{NOTES[0]}. {NOTES[1]}.</p>
          </div>
          <div className={cn(panel, 'p-4 text-left')}>
            <p className="flex items-baseline justify-between gap-3 text-[13px] text-muted-foreground">Obsidian {status(2.9, 'Sent')}</p>
            <p className="mt-2 text-[12px] text-muted-foreground">Travel / Trip to Lisbon.md</p>
            <pre className="mt-2 whitespace-pre-wrap font-mono text-[12px] leading-relaxed text-foreground">{`# Trip to Lisbon\n\n- ${NOTES[0]}\n- ${NOTES[1]}`}</pre>
          </div>
        </div>

        <Arrow seconds={3.3} />
        <div className="lp-in grid gap-3" style={at(3.5)}>
          <p className="text-[13px] text-muted-foreground">Todos</p>
          <div className={cn(panel, 'p-4 text-left')}>
            <p className="flex items-baseline justify-between gap-3 text-[13px] text-muted-foreground">Todoist · Inbox {status(4.2, '2 tasks added')}</p>
            <ul className="mt-2 flex flex-col gap-1.5 text-[14px]">
              {TODOS.map((todo) => <li key={todo}><Todo>{todo}</Todo></li>)}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}

function ShotTabs({ current }: { current: string }) {
  return (
    <div className="mb-5 flex gap-6 border-b border-border font-display text-[15px] font-medium">
      {['Stream', 'Cards', 'List'].map((tab) => (
        <span
          key={tab}
          className={cn('-mb-px border-b-2 pb-2.5', tab === current ? 'border-foreground text-foreground' : 'border-transparent text-muted-foreground')}
        >
          {tab}
        </span>
      ))}
    </div>
  );
}

/** Chapter 1: the Stream, newest pages as readable text. */
export function StreamShot() {
  const entries = [
    { time: '10:42', notebook: 'Travel', title: 'Trip to Lisbon', text: 'Fly out on a Tuesday. Ana knows a good café.', sent: ['Notion'], seconds: 0.3 },
    { time: '09:15', notebook: 'Journal', title: 'Morning pages', text: 'Slept badly, walked to the lake anyway. Worth it for the light.', sent: [], pending: true, seconds: 0.5 },
    { time: 'Yesterday', notebook: 'Home', title: 'Call with the plumber', text: 'The boiler needs a new valve. He comes Thursday at eight.', sent: ['Obsidian'], seconds: 0.7 },
  ];
  return (
    <div
      role="img"
      aria-label="The rMirror stream: three recently written pages shown as text, each with its notebook, title, where it was sent and a link to the original handwritten page."
      className={cn(panel, 'p-6 sm:p-7')}
    >
      <ShotTabs current="Stream" />
      <ul className="flex flex-col divide-y divide-border">
        {entries.map(({ time, notebook, title, text, sent, pending, seconds }) => (
          <li key={title} className="lp-in grid grid-cols-[4.5rem_minmax(0,1fr)] gap-3 py-4 first:pt-0 last:pb-0" style={at(seconds)}>
            <span className="pt-1 text-[13px] text-muted-foreground">{time}</span>
            <span>
              <span className="block font-display text-[19px] font-medium leading-tight">
                <span className="text-muted-foreground">{notebook} · </span>{title}
              </span>
              {pending ? (
                <Swap
                  seconds={2.2}
                  className="mt-1.5 text-[14px]"
                  from={<span className="text-status-wait">Being transcribed</span>}
                  to={<span className="leading-relaxed">{text}</span>}
                />
              ) : (
                <span className="mt-1.5 block text-[14px] leading-relaxed">{text}</span>
              )}
              <span className="mt-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-[13px]">
                <SentTo names={sent} variant="line" />
                <span className="text-muted-foreground underline underline-offset-[3px]">Original page</span>
              </span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Chapter 2: a todo ticked in Todoist shows as done in rMirror. */
export function TodoShot() {
  const first = TODOS[0];
  const second = TODOS[1];
  return (
    <div
      role="img"
      aria-label="Two handwritten todos listed in rMirror and in Todoist. One is ticked in Todoist and then shows as done in rMirror too."
      className="grid gap-4 sm:grid-cols-2"
    >
      <div className={cn(panel, 'lp-in p-5')} style={at(0.3)}>
        <p className="text-[13px] text-muted-foreground">rMirror · Todos</p>
        <p className="mt-3 font-display text-[19px] font-medium leading-tight">
          <span className="text-muted-foreground">Travel · </span>Trip to Lisbon
        </p>
        <ul className="mt-3 flex flex-col gap-2 text-[15px]">
          <li><Swap seconds={2.6} from={<Todo>{first}</Todo>} to={<Todo done>{first}</Todo>} /></li>
          <li><Todo>{second}</Todo></li>
        </ul>
        <p className="lp-in mt-4 text-[13px] font-semibold text-status-sent" style={at(2.9)}>Ticked in Todoist</p>
      </div>
      <div className={cn(panel, 'lp-in p-5')} style={at(0.55)}>
        <p className="text-[13px] text-muted-foreground">Todoist · Inbox</p>
        <ul className="mt-3 flex flex-col gap-2 text-[15px]">
          <li><Swap seconds={1.7} from={<Todo>{first}</Todo>} to={<Todo done>{first}</Todo>} /></li>
          <li><Todo>{second}</Todo></li>
          <li><Todo>Buy cat food</Todo></li>
        </ul>
      </div>
    </div>
  );
}

/** Chapter 3: one search across every notebook. */
export function SearchShot() {
  const hit = (before: string, match: string, after: string) => (
    <>
      {before}
      <span className="rounded-[3px] bg-secondary px-0.5 font-semibold">{match}</span>
      {after}
    </>
  );
  const results = [
    { notebook: 'Travel', title: 'Trip to Lisbon', date: '21 Dec', text: hit('Trip to ', 'Lisbon', ': fly out on a Tuesday.'), seconds: 1.5 },
    { notebook: 'Journal', title: 'Friday notes', date: '3 Dec', text: hit('Dreamt about ', 'Lisbon', ' again. Time to book.'), seconds: 1.7 },
    { notebook: 'Recipes', title: 'Dinner ideas', date: '14 Oct', text: hit('Custard tarts like the ones in ', 'Lisbon', '.'), seconds: 1.9 },
  ];
  return (
    <div
      role="img"
      aria-label="A search for Lisbon finds three handwritten pages from different notebooks, with the matching words marked."
      className={cn(panel, 'p-6 sm:p-7')}
    >
      <div className="rounded-control border border-input bg-background px-3.5 py-2.5 text-[15px]">
        <span className="lp-write inline-block" style={at(0.4, 0.6)}>Lisbon</span>
      </div>
      <p className="lp-in mt-5 text-[13px] text-muted-foreground" style={at(1.4)}>3 pages in all notebooks</p>
      <ul className="mt-2 flex flex-col divide-y divide-border">
        {results.map(({ notebook, title, date, text, seconds }) => (
          <li key={title} className="lp-in py-3.5 last:pb-0" style={at(seconds)}>
            <span className="flex items-baseline justify-between gap-4">
              <span className="font-display text-[18px] font-medium leading-tight">
                <span className="text-muted-foreground">{notebook} · </span>{title}
              </span>
              <span className="shrink-0 text-[13px] text-muted-foreground">{date}</span>
            </span>
            <span className="mt-1 block text-[14px] leading-relaxed">{text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
