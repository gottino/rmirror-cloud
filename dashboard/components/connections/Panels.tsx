'use client';

import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { Button, LoadError } from '@/components/ui';
import { ErrorLine, mainButton, textButton } from './ConnectionRow';

const CREATE = '__create__';

const panelClass = 'mt-4 max-w-[620px] rounded-[10px] bg-muted p-4 sm:px-5 sm:pb-5 sm:pt-[18px]';
const titleClass = 'mb-1 text-[16.5px] font-semibold leading-[1.35] text-foreground';
const noteClass = 'text-[15px] text-muted-foreground';
const actsClass = 'mt-3.5 flex flex-wrap items-center gap-x-[22px] gap-y-2.5';

const messageOf = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);

/** On open: scroll the panel into view (no animation under reduced motion) and focus `target`, or the panel. */
function useOpenedPanel(panel: RefObject<HTMLElement>, target?: RefObject<HTMLElement>) {
  useEffect(() => {
    const el = panel.current;
    if (!el) return;
    const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    (target?.current ?? el).focus({ preventScroll: true });
    el.scrollIntoView?.({ behavior: reduced ? 'auto' : 'smooth', block: 'nearest' });
    // once, when the panel opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

export interface PickerChoice {
  id: string;
  name: string;
}

export interface PickerPanelProps {
  title: string;
  note: string | null;
  /** What is loaded, for the loading line: "Notion databases". */
  what: string;
  load: () => Promise<PickerChoice[]>;
  /** Id of the option checked first; the first option when null or not in the list. */
  current: string | null;
  freshName: string;
  go: string;
  onPick: (choice: PickerChoice | { create: string }) => Promise<void>;
  onCancel: () => void;
}

export function PickerPanel({ title, note, what, load, current, freshName, go, onPick, onCancel }: PickerPanelProps) {
  const titleId = useId();
  const [options, setOptions] = useState<PickerChoice[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  // Incremented by "Try again"; each value loads the list once
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<string>(CREATE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const checked = useRef<HTMLInputElement>(null);
  const loadRef = useRef(load);
  loadRef.current = load;

  useOpenedPanel(root);

  useEffect(() => {
    let alive = true;
    loadRef.current().then(
      (list) => {
        if (!alive) return;
        setLoadError(false);
        setOptions(list);
        setSelected(list.find((o) => o.id === current)?.id ?? list[0]?.id ?? CREATE);
      },
      () => {
        if (!alive) return;
        setLoadError(true);
        setOptions([]);
      },
    );
    return () => {
      alive = false;
    };
    // load when the panel opens and on "Try again"
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  // The list arrived: move focus from the panel to the option that is checked
  const ready = options !== null;
  useEffect(() => {
    if (ready && root.current && (document.activeElement === root.current || document.activeElement === document.body)) {
      checked.current?.focus({ preventScroll: true });
    }
  }, [ready]);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const hit = options?.find((o) => o.id === selected);
      await onPick(hit ?? { create: freshName });
    } catch (err) {
      setError(messageOf(err, 'Please try again'));
    } finally {
      setBusy(false);
    }
  }

  const radio = (value: string, label: string) => (
    <label key={value} className="flex items-center gap-2.5 py-[7px] text-[15.5px] text-foreground">
      <input
        ref={selected === value ? checked : undefined}
        type="radio"
        name={titleId}
        value={value}
        checked={selected === value}
        onChange={() => setSelected(value)}
        disabled={busy}
        className="m-0 h-4 w-4 accent-foreground"
      />
      {label}
    </label>
  );

  return (
    <div ref={root} tabIndex={-1} aria-labelledby={titleId} role="group" className={panelClass}>
      <h4 id={titleId} className={titleClass}>{title}</h4>
      {note && <p className={noteClass}>{note}</p>}
      {options === null ? (
        <p role="status" className={`${noteClass} mt-2`}>Loading your {what}…</p>
      ) : (
        <div className="mt-2">
          {loadError && <LoadError message="Couldn’t load the list." onRetry={() => setAttempt((n) => n + 1)} className="mb-1" />}
          {options.map((o) => radio(o.id, o.name))}
          {radio(CREATE, `Make a new one called “${freshName}”`)}
        </div>
      )}
      {error && <ErrorLine>{error}</ErrorLine>}
      <div className={actsClass}>
        {options !== null && (
          <Button variant="primary" className={mainButton} onClick={() => void submit()} disabled={busy}>
            {go}
          </Button>
        )}
        <button type="button" onClick={onCancel} disabled={busy} className={textButton}>
          Cancel
        </button>
      </div>
    </div>
  );
}

export interface AskPanelProps {
  title: string;
  body: string;
  yes: string;
  no: string;
  onYes: () => Promise<void>;
  onNo: () => void;
}

/** A question inside the row. Focus lands on the safe answer, never on the one that acts. */
export function AskPanel({ title, body, yes, no, onYes, onNo }: AskPanelProps) {
  const titleId = useId();
  const root = useRef<HTMLDivElement>(null);
  const noRef = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useOpenedPanel(root, noRef);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await onYes();
    } catch (err) {
      setError(messageOf(err, 'Please try again'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div ref={root} tabIndex={-1} role="group" aria-labelledby={titleId} className={panelClass}>
      <h4 id={titleId} className={titleClass}>{title}</h4>
      <p className={noteClass}>{body}</p>
      {error && <ErrorLine>{error}</ErrorLine>}
      <div className={actsClass}>
        <Button variant="secondary" className={mainButton} onClick={() => void confirm()} disabled={busy}>
          {yes}
        </Button>
        <button ref={noRef} type="button" onClick={onNo} disabled={busy} className={textButton}>
          {no}
        </button>
      </div>
    </div>
  );
}

/** The Obsidian key, shown once. It lives in the props of this panel and nowhere else. */
export function KeyPanel({ apiKey, onDone }: { apiKey: string; onDone: () => void }) {
  const titleId = useId();
  const root = useRef<HTMLDivElement>(null);
  const copyRef = useRef<HTMLButtonElement>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useOpenedPanel(root, copyRef);

  async function copy() {
    try {
      await navigator.clipboard.writeText(apiKey);
      setCopied(true);
      setError(null);
    } catch {
      setError('Couldn’t copy. Select the key and copy it by hand.');
    }
  }

  return (
    <div ref={root} tabIndex={-1} role="group" aria-labelledby={titleId} className={panelClass}>
      <h4 id={titleId} className={titleClass}>Paste this key into the rMirror plugin in Obsidian</h4>
      <p className={noteClass}>You find the field in Obsidian under Settings, rMirror. The key is shown only this once.</p>
      <code className="mb-2 mt-3 block break-all rounded-lg border border-border bg-background px-3 py-2.5 font-mono text-sm font-medium leading-[1.4]">
        {apiKey}
      </code>
      {error && <ErrorLine>{error}</ErrorLine>}
      <span role="status" className="sr-only">{copied ? 'Key copied' : ''}</span>
      <div className={actsClass}>
        <Button ref={copyRef} variant="primary" className={mainButton} onClick={() => void copy()}>
          {copied ? 'Copied' : 'Copy key'}
        </Button>
        <button type="button" onClick={onDone} className={textButton}>
          Done
        </button>
      </div>
    </div>
  );
}
