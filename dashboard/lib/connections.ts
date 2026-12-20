import { parseServerDate } from '@/lib/serverDate';
import { formatDay } from '@/lib/dates';
import type { IntegrationConfig, ObsidianStatusResponse, TodoistStatus } from '@/lib/api';

export type ConnectionKey = 'notion' | 'obsidian' | 'todoist' | 'ntodos';
/** `unknown`: the status request failed, so we cannot say whether it is connected. */
export type ConnectionPhase = 'off' | 'half' | 'on' | 'broken' | 'unknown';

/**
 * `null` for `obsidian` / `todoist` means "not connected" unless the key is listed in
 * `unknown`, where the status request failed and nothing is known. It never means "still
 * loading": the screen keeps its own loading and error state.
 */
export interface ConnectionsData {
  integrations: IntegrationConfig[];
  obsidian: ObsidianStatusResponse | null;
  todoist: TodoistStatus | null;
  /** Connections whose status request failed; their `null` above means "unknown", not "off". */
  unknown?: ConnectionKey[];
}

export interface ConnectionState {
  key: ConnectionKey;
  phase: ConnectionPhase;
  lastSent: string | null;
}

export type Panel =
  | 'notion.db'
  | 'notion.off'
  | 'obsidian.key'
  | 'obsidian.renew'
  | 'obsidian.off'
  | 'todoist.project'
  | 'todoist.off'
  | 'ntodos.db'
  | 'ntodos.off';

type States = Record<ConnectionKey, ConnectionState>;
type Name = 'Notion' | 'Obsidian' | 'Todoist';

export const TARGET: Record<ConnectionKey, string> = {
  notion: 'notion',
  obsidian: 'obsidian',
  todoist: 'todoist',
  ntodos: 'notion-todos',
};

const NAME: Record<ConnectionKey, Name> = {
  notion: 'Notion',
  obsidian: 'Obsidian',
  todoist: 'Todoist',
  ntodos: 'Notion',
};

function notionLike(data: ConnectionsData, key: 'notion' | 'ntodos'): ConnectionState {
  const entry = data.integrations.find((i) => i.target_name === TARGET[key]);
  if (!entry) return { key, phase: 'off', lastSent: null };
  const phase: ConnectionPhase = entry.needs_reconnect ? 'broken' : entry.is_enabled ? 'on' : 'half';
  return { key, phase, lastSent: entry.last_synced_at };
}

export function connectionStates(data: ConnectionsData): States {
  const { obsidian, todoist } = data;
  const obsidianState: ConnectionState = {
    key: 'obsidian',
    phase: data.unknown?.includes('obsidian') ? 'unknown' : obsidian?.enabled ? 'on' : 'off',
    lastSent: obsidian?.enabled ? obsidian.last_sync : null,
  };
  let todoistPhase: ConnectionPhase = 'off';
  if (data.unknown?.includes('todoist')) todoistPhase = 'unknown';
  else if (todoist?.needs_reconnect) todoistPhase = 'broken';
  else if (todoist?.connected && todoist.project_id) todoistPhase = 'on';
  // Signed in, no project yet: the backend keeps `connected` false until one is chosen.
  else if (todoist?.connected || todoist?.authorized) todoistPhase = 'half';
  return {
    notion: notionLike(data, 'notion'),
    obsidian: obsidianState,
    todoist: { key: 'todoist', phase: todoistPhase, lastSent: todoist ? todoist.last_sync : null },
    ntodos: notionLike(data, 'ntodos'),
  };
}

export function hasUnknown(s: States): boolean {
  return (Object.keys(s) as ConnectionKey[]).some((k) => s[k].phase === 'unknown');
}

export function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function targets(s: States) {
  const pages: Name[] = [];
  if (s.notion.phase === 'on') pages.push('Notion');
  if (s.obsidian.phase === 'on') pages.push('Obsidian');
  const todos: Name[] = [];
  if (s.todoist.phase === 'on') todos.push('Todoist');
  if (s.ntodos.phase === 'on') todos.push('Notion');
  return { pages, todos };
}

export function connectionsLead(s: States): { headline: string; line: string } {
  const { pages, todos } = targets(s);
  const broken: Name[] = [];
  for (const key of ['notion', 'obsidian', 'todoist', 'ntodos'] as ConnectionKey[]) {
    if (s[key].phase === 'broken' && !broken.includes(NAME[key])) broken.push(NAME[key]);
  }
  if (broken.length > 0) {
    const headline = `${joinNames(broken)} ${broken.length > 1 ? 'need' : 'needs'} reconnecting.`;
    let line = pages.length > 0
      ? `Pages still go to ${joinNames(pages)}.`
      : s.obsidian.phase === 'unknown' ? 'Couldn’t check where pages go.' : 'Pages stay here for now.';
    if (todos.length > 0) line += ` Todos still go to ${joinNames(todos)}.`;
    else if (s.todoist.phase === 'unknown') line += ' Couldn’t check where todos go.';
    return { headline, line };
  }
  const pagesUnknown = s.obsidian.phase === 'unknown';
  const todosUnknown = s.todoist.phase === 'unknown';
  if (pages.length === 0 && todos.length === 0) {
    if (pagesUnknown || todosUnknown) {
      return { headline: 'Couldn’t check every connection.', line: 'Try again in a moment.' };
    }
    return {
      headline: 'Your pages stay here.',
      line: 'Connect an app and each page is sent there as soon as it is transcribed.',
    };
  }
  // Never claim "stays here" for something that could not be checked.
  const headline = pages.length > 0
    ? `Pages go to ${joinNames(pages)}.`
    : pagesUnknown ? 'Couldn’t check where pages go.' : 'Pages stay here.';
  const line = todos.length > 0
    ? `Todos go to ${joinNames(todos)}.`
    : todosUnknown ? 'Couldn’t check where todos go.' : 'Todos stay here.';
  return { headline, line };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Relative date for a server timestamp; null when the value is not a valid date. Never throws. */
export function when(iso: string | null | undefined, now: Date = new Date()): string | null {
  const d = parseServerDate(iso);
  if (!d) return null;
  const seconds = Math.max(0, Math.floor((now.getTime() - d.getTime()) / 1000));
  if (seconds < 60) return 'a few moments ago';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${plural(minutes, 'minute', 'minutes')} ago`;
  const days = Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000);
  if (days <= 0) return `${plural(Math.floor(minutes / 60), 'hour', 'hours')} ago`;
  if (days <= 6) return `on ${new Intl.DateTimeFormat('en-GB', { weekday: 'long' }).format(d)}`;
  return `on ${formatDay(d, now, { long: true })}`;
}

export function rowStatus(
  key: ConnectionKey,
  s: States,
  data: ConnectionsData,
  now: Date = new Date(),
): { tone: 'ok' | 'problem' | 'soft'; label: string | null; facts: string | null } {
  const { phase, lastSent } = s[key];
  if (phase === 'off') return { tone: 'soft', label: null, facts: null };
  if (phase === 'unknown') return { tone: 'soft', label: null, facts: 'Couldn’t check this connection.' };
  if (phase === 'half') {
    const what = key === 'todoist' ? 'project' : 'database';
    return { tone: 'soft', label: null, facts: `Not finished: choose a ${what}` };
  }
  const label = phase === 'on' ? 'Connected' : 'Not sending';
  const tone = phase === 'on' ? 'ok' : 'problem';
  // lastSent set but unreadable: drop the fact rather than claim "nothing sent".
  const at = when(lastSent, now);
  const sentFact = (what: string) => (at ? `${what} ${at}` : lastSent ? null : 'Nothing sent yet');

  if (key === 'notion') {
    if (phase === 'broken') return { tone, label, facts: at ? `Last page sent ${at}` : null };
    return { tone, label, facts: sentFact('Last page sent') };
  }
  if (key === 'ntodos') {
    if (phase === 'broken') {
      return { tone, label, facts: s.notion.phase === 'broken' ? 'Reconnect Notion above' : null };
    }
    return { tone, label, facts: sentFact('Last todo sent') };
  }
  if (key === 'obsidian') {
    const o = data.obsidian as ObsidianStatusResponse; // phase 'on' implies it is set
    if (!o.last_sync) {
      return { tone: 'soft', label: null, facts: 'Waiting for the plugin to fetch your pages for the first time' };
    }
    const facts = [`${plural(o.total_notebooks_synced, 'notebook', 'notebooks')} in your vault`];
    if (o.pending_notebooks > 0) facts.push(`${o.pending_notebooks} on the way`);
    if (at) facts.push(`last fetched ${at}`);
    return { tone, label, facts: facts.join(', ') };
  }
  // todoist
  if (phase === 'broken') return { tone, label, facts: null };
  const t = data.todoist as TodoistStatus; // phase 'on' implies it is set
  if (t.todos_synced === 0) return { tone, label, facts: 'Nothing sent yet' };
  const facts = [`${plural(t.todos_synced, 'todo', 'todos')} sent`];
  if (at) facts.push(`last one ${at}`);
  return { tone, label, facts: facts.join(', ') };
}

export function sidebarPlaces(s: States): { name: Name; reconnect: boolean }[] {
  const out: { name: Name; reconnect: boolean }[] = [];
  const rows: [Name, ConnectionKey][] = [
    ['Notion', 'notion'],
    ['Obsidian', 'obsidian'],
    ['Todoist', 'todoist'],
  ];
  for (const [name, key] of rows) {
    const phase = s[key].phase;
    if (phase === 'on' || phase === 'broken') out.push({ name, reconnect: phase === 'broken' });
  }
  return out;
}

export function connectedCount(s: States): number {
  return (Object.keys(s) as ConnectionKey[]).filter((k) => s[k].phase === 'on' || s[k].phase === 'broken').length;
}

export function panelForPick(pick: string | null, s: States): Panel | null {
  const map: Record<string, [ConnectionKey, Panel]> = {
    notion: ['notion', 'notion.db'],
    'notion-todos': ['ntodos', 'ntodos.db'],
    todoist: ['todoist', 'todoist.project'],
  };
  const hit = pick ? map[pick] : undefined;
  if (!hit) return null;
  const phase = s[hit[0]].phase;
  return phase === 'on' || phase === 'half' ? hit[1] : null;
}
