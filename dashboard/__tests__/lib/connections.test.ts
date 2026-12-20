import { describe, it, expect } from 'vitest';
import {
  connectionStates, connectionsLead, rowStatus, sidebarPlaces, connectedCount, panelForPick, when, joinNames,
  type ConnectionsData,
} from '@/lib/connections';
import type { ConnectionKey } from '@/lib/connections';

const now = new Date(2026, 10, 16, 12, 0);
const iso = (d: Date) => d.toISOString();

const cfg = (target_name: string, extra: Record<string, unknown> = {}) => ({
  id: 1, target_name, is_enabled: true, created_at: '', updated_at: '', last_synced_at: null, ...extra,
});
const obs = (extra: Record<string, unknown> = {}) => ({
  enabled: true, last_sync: iso(new Date(2026, 10, 16, 11, 58)), total_notebooks_synced: 212,
  total_pages_synced: 900, pending_notebooks: 3, ...extra,
});
const td = (extra: Record<string, unknown> = {}) => ({
  connected: true, project_name: 'Inbox', project_id: 'p1', last_sync: iso(new Date(2026, 10, 13, 9, 0)),
  todos_synced: 11, ...extra,
});
const none: ConnectionsData = { integrations: [], obsidian: null, todoist: null };
const lastNotion = iso(new Date(2026, 10, 9, 9, 0));
const three: ConnectionsData = {
  integrations: [cfg('notion', { last_synced_at: lastNotion })], obsidian: obs(), todoist: td(),
};
const notionBrokenWithTodos: ConnectionsData = {
  integrations: [
    cfg('notion', { needs_reconnect: true, last_synced_at: lastNotion }),
    cfg('notion-todos', { needs_reconnect: true }),
  ],
  obsidian: obs(), todoist: td(),
};
const onlyNotionBroken: ConnectionsData = {
  integrations: [cfg('notion', { needs_reconnect: true })], obsidian: null, todoist: null,
};
const todoistOnly: ConnectionsData = { ...none, todoist: td() };
const obsidianOnly: ConnectionsData = { ...none, obsidian: obs() };
const obsFresh: ConnectionsData = { ...none, obsidian: obs({ last_sync: null }) };

describe('connections', () => {
  it('three connected', () => {
    const s = connectionStates(three);
    expect(connectionsLead(s)).toEqual({ headline: 'Pages go to Notion and Obsidian.', line: 'Todos go to Todoist.' });
    expect(connectedCount(s)).toBe(3);
    expect(sidebarPlaces(s)).toEqual([
      { name: 'Notion', reconnect: false }, { name: 'Obsidian', reconnect: false }, { name: 'Todoist', reconnect: false },
    ]);
  });
  it('Notion broken', () => {
    const s = connectionStates(notionBrokenWithTodos);
    expect(connectionsLead(s)).toEqual({
      headline: 'Notion needs reconnecting.', line: 'Pages still go to Obsidian. Todos still go to Todoist.',
    });
    expect(rowStatus('notion', s, notionBrokenWithTodos, now))
      .toEqual({ tone: 'problem', label: 'Not sending', facts: 'Last page sent on 9 November' });
    expect(rowStatus('ntodos', s, notionBrokenWithTodos, now))
      .toEqual({ tone: 'problem', label: 'Not sending', facts: 'Reconnect Notion above' });
    expect(sidebarPlaces(s)[0]).toEqual({ name: 'Notion', reconnect: true });
  });
  it('two broken rows are named together', () => {
    const d: ConnectionsData = { ...onlyNotionBroken, todoist: td({ needs_reconnect: true }) };
    expect(connectionsLead(connectionStates(d)).headline).toBe('Notion and Todoist need reconnecting.');
  });
  it('only Notion broken and nothing else', () => {
    expect(connectionsLead(connectionStates(onlyNotionBroken)))
      .toEqual({ headline: 'Notion needs reconnecting.', line: 'Pages stay here for now.' });
  });
  it('nothing connected', () => {
    expect(connectionsLead(connectionStates(none))).toEqual({
      headline: 'Your pages stay here.',
      line: 'Connect an app and each page is sent there as soon as it is transcribed.',
    });
    expect(sidebarPlaces(connectionStates(none))).toEqual([]);
  });
  it('todos only', () => {
    expect(connectionsLead(connectionStates(todoistOnly))).toEqual({ headline: 'Pages stay here.', line: 'Todos go to Todoist.' });
  });
  it('pages only', () => {
    expect(connectionsLead(connectionStates(obsidianOnly)).line).toBe('Todos stay here.');
  });
  it('Obsidian waiting for its first fetch, then counting', () => {
    expect(rowStatus('obsidian', connectionStates(obsFresh), obsFresh, now))
      .toEqual({ tone: 'soft', label: null, facts: 'Waiting for the plugin to fetch your pages for the first time' });
    expect(rowStatus('obsidian', connectionStates(three), three, now))
      .toEqual({ tone: 'ok', label: 'Connected', facts: '212 notebooks in your vault, 3 on the way, last fetched 2 minutes ago' });
  });
  it('Obsidian singular and no pending', () => {
    const d = { ...none, obsidian: obs({ total_notebooks_synced: 1, pending_notebooks: 0 }) };
    expect(rowStatus('obsidian', connectionStates(d), d, now).facts).toBe('1 notebook in your vault, last fetched 2 minutes ago');
  });
  it('Todoist sent nothing yet, then some', () => {
    const fresh = { ...none, todoist: td({ todos_synced: 0, last_sync: null }) };
    expect(rowStatus('todoist', connectionStates(fresh), fresh, now).facts).toBe('Nothing sent yet');
    expect(rowStatus('todoist', connectionStates(three), three, now))
      .toEqual({ tone: 'ok', label: 'Connected', facts: '11 todos sent, last one on Friday' });
    const one = { ...none, todoist: td({ todos_synced: 1 }) };
    expect(rowStatus('todoist', connectionStates(one), one, now).facts).toBe('1 todo sent, last one on Friday');
  });
  it('Notion rows on', () => {
    const d: ConnectionsData = { integrations: [cfg('notion'), cfg('notion-todos', { last_synced_at: iso(new Date(2026, 10, 16, 9, 0)) })], obsidian: null, todoist: null };
    const s = connectionStates(d);
    expect(rowStatus('notion', s, d, now).facts).toBe('Nothing sent yet');
    expect(rowStatus('ntodos', s, d, now).facts).toBe('Last todo sent 3 hours ago');
    expect(connectedCount(s)).toBe(2);
  });
  it('half set up rows ask to finish', () => {
    const d: ConnectionsData = {
      integrations: [cfg('notion', { is_enabled: false })], obsidian: null, todoist: td({ project_id: null }),
    };
    const s = connectionStates(d);
    expect(s.notion.phase).toBe('half');
    expect(rowStatus('notion', s, d, now)).toEqual({ tone: 'soft', label: null, facts: 'Not finished: choose a database' });
    expect(rowStatus('todoist', s, d, now).facts).toBe('Not finished: choose a project');
    expect(rowStatus('obsidian', s, d, now)).toEqual({ tone: 'soft', label: null, facts: null });
    expect(connectionsLead(s).headline).toBe('Your pages stay here.');
  });
  it('Todoist signed in but without a project is half set up, as the backend reports it', () => {
    // The backend sends connected:false until a project is chosen; authorized tells it from "off".
    const d: ConnectionsData = {
      ...none, todoist: td({ connected: false, authorized: true, project_id: null, project_name: null, todos_synced: 0, last_sync: null }),
    };
    const s = connectionStates(d);
    expect(s.todoist.phase).toBe('half');
    expect(rowStatus('todoist', s, d, now).facts).toBe('Not finished: choose a project');
    expect(panelForPick('todoist', s)).toBe('todoist.project');
  });
  it('Todoist never signed in is off', () => {
    const d: ConnectionsData = { ...none, todoist: td({ connected: false, authorized: false, project_id: null }) };
    expect(connectionStates(d).todoist.phase).toBe('off');
    expect(panelForPick('todoist', connectionStates(d))).toBeNull();
  });
  it('opens a picker only for a usable connection', () => {
    expect(panelForPick('notion', connectionStates(three))).toBe('notion.db');
    expect(panelForPick('notion-todos', connectionStates({ ...none, integrations: [cfg('notion-todos')] }))).toBe('ntodos.db');
    expect(panelForPick('notion', connectionStates(notionBrokenWithTodos))).toBeNull();
    expect(panelForPick('todoist', connectionStates(none))).toBeNull();
    expect(panelForPick('bogus', connectionStates(three))).toBeNull();
    expect(panelForPick(null, connectionStates(three))).toBeNull();
  });
  it.each([
    [new Date(2026, 10, 16, 11, 59, 40), 'a few moments ago'],
    [new Date(2026, 10, 16, 11, 59, 0), '1 minute ago'],
    [new Date(2026, 10, 16, 11, 58), '2 minutes ago'],
    [new Date(2026, 10, 16, 9, 0), '3 hours ago'],
    [new Date(2026, 10, 13, 9, 0), 'on Friday'],
    [new Date(2026, 10, 2, 9, 0), 'on 2 November'],
    [new Date(2025, 10, 2, 9, 0), 'on 2 November 2025'],
  ])('when(%s)', (d, text) => expect(when(d.toISOString(), now)).toBe(text));
  it('never throws on an unreadable timestamp and returns null', () => {
    for (const bad of ['', '   ', 'garbage', '2026-13-45T99:00:00', null, undefined]) {
      expect(when(bad, now)).toBeNull();
    }
  });
  it('drops the fact when a timestamp is unreadable', () => {
    const d: ConnectionsData = {
      integrations: [cfg('notion', { last_synced_at: 'garbage' }), cfg('notion-todos', { last_synced_at: 'garbage' })],
      obsidian: obs({ last_sync: 'garbage' }), todoist: td({ last_sync: 'garbage' }),
    };
    const s = connectionStates(d);
    expect(rowStatus('notion', s, d, now).facts).toBeNull();
    expect(rowStatus('ntodos', s, d, now).facts).toBeNull();
    expect(rowStatus('obsidian', s, d, now).facts).toBe('212 notebooks in your vault, 3 on the way');
    expect(rowStatus('todoist', s, d, now).facts).toBe('11 todos sent');
  });
  describe('naive server timestamps are UTC (zone Europe/Zurich)', () => {
    it('runs in Europe/Zurich', () => {
      expect(new Date(2026, 10, 16, 12, 0).toISOString()).toBe('2026-11-16T11:00:00.000Z');
    });
    it('a few minutes ago', () => {
      expect(when('2026-11-16T10:58:00', now)).toBe('2 minutes ago');
      expect(when('2026-11-16T10:58:00.123456', now)).toBe('1 minute ago');
    });
    it('late yesterday evening, seen just after local midnight', () => {
      const late = new Date(Date.UTC(2026, 10, 16, 23, 10)); // 00:10 on 17 November
      expect(when('2026-11-16T22:50:00', late)).toBe('20 minutes ago');
      expect(when('2026-11-16T21:30:00', late)).toBe('on Monday');
    });
    it('6 versus 7 days back', () => {
      expect(when('2026-11-10T09:00:00', now)).toBe('on Tuesday');
      expect(when('2026-11-09T09:00:00', now)).toBe('on 9 November');
    });
    it('December to January', () => {
      const jan = new Date(Date.UTC(2027, 0, 2, 9, 0));
      expect(when('2026-12-31T23:30:00', jan)).toBe('on Friday');
      expect(when('2026-12-20T10:00:00', jan)).toBe('on 20 December 2026');
    });
  });
  it('joinNames', () => {
    expect(joinNames(['Notion'])).toBe('Notion');
    expect(joinNames(['Notion', 'Obsidian'])).toBe('Notion and Obsidian');
    expect(joinNames(['A', 'B', 'C'])).toBe('A, B and C');
  });
});

describe('unknown connections', () => {
  const base = { integrations: [], obsidian: null, todoist: null };
  const unknownData = { ...base, unknown: ['obsidian' as const, 'todoist' as const] };

  it('marks a connection whose status request failed as unknown, not off', () => {
    const s = connectionStates(unknownData);
    expect(s.obsidian.phase).toBe('unknown');
    expect(s.todoist.phase).toBe('unknown');
    expect(connectionStates(base).obsidian.phase).toBe('off');
  });

  it('gives an unknown row a plain line with no tone, label or action', () => {
    const data = unknownData;
    const s = connectionStates(data);
    expect(rowStatus('obsidian', s, data)).toEqual({ tone: 'soft', label: null, facts: 'Couldn’t check this connection.' });
  });

  it('leaves unknown out of counts and the sidebar list', () => {
    const s = connectionStates({ ...unknownData, integrations: [{ target_name: 'notion', is_enabled: true, needs_reconnect: false, last_synced_at: null } as never] });
    expect(connectedCount(s)).toBe(1);
    expect(sidebarPlaces(s)).toEqual([{ name: 'Notion', reconnect: false }]);
  });

  it('does not claim "Your pages stay here" when something is unknown', () => {
    const lead = connectionsLead(connectionStates(unknownData));
    expect(lead.headline).toBe('Couldn’t check every connection.');
  });

  it('does not say pages stay here when a page destination is unknown', () => {
    const s = connectionStates({
      integrations: [], obsidian: null,
      todoist: { connected: true, needs_reconnect: false, project_id: 'p', last_sync: null, todos_synced: 0 } as never,
      unknown: ['obsidian'],
    });
    expect(connectionsLead(s)).toEqual({ headline: 'Couldn’t check where pages go.', line: 'Todos go to Todoist.' });
  });

  it('does not say todos stay here when Todoist is unknown', () => {
    const s = connectionStates({
      integrations: [{ target_name: 'notion', is_enabled: true, needs_reconnect: false, last_synced_at: null } as never],
      obsidian: null, todoist: null, unknown: ['todoist'],
    });
    expect(connectionsLead(s)).toEqual({ headline: 'Pages go to Notion.', line: 'Couldn’t check where todos go.' });
  });

  it('never says pages or todos stay here while a destination of that kind is unknown', () => {
    const phases = ['off', 'on', 'broken', 'unknown'] as const;
    const mk = (k: ConnectionKey, phase: (typeof phases)[number]) => ({ key: k, phase, lastSent: null });
    let checked = 0;
    for (const notion of ['off', 'on', 'broken'] as const)
      for (const obsidian of phases)
        for (const todoist of phases)
          for (const ntodos of ['off', 'on', 'broken'] as const) {
            const s = {
              notion: mk('notion', notion), obsidian: mk('obsidian', obsidian),
              todoist: mk('todoist', todoist), ntodos: mk('ntodos', ntodos),
            };
            const { headline, line } = connectionsLead(s);
            const text = `${headline} ${line}`;
            const pageSentence = text.split(/(?<=\.)\s/).filter((t) => /^(Your pages|Pages) stay here/.test(t));
            const todoSentence = text.split(/(?<=\.)\s/).filter((t) => /^Todos stay here/.test(t));
            if (obsidian === 'unknown') expect(pageSentence, JSON.stringify(s)).toEqual([]);
            if (todoist === 'unknown') expect(todoSentence, JSON.stringify(s)).toEqual([]);
            checked++;
          }
    expect(checked).toBe(3 * 4 * 4 * 3);
  });

  it('a broken connection with Obsidian unknown does not claim pages stay here', () => {
    const s = connectionStates({
      integrations: [{ target_name: 'notion-todos', is_enabled: true, needs_reconnect: true, last_synced_at: null } as never],
      obsidian: null, todoist: null, unknown: ['obsidian'],
    });
    expect(connectionsLead(s).line).toBe('Couldn’t check where pages go.');
  });
});
