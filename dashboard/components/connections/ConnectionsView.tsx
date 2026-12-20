'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui';
import { Skeleton } from '@/components/Skeleton';
import {
  createNotionDatabase,
  createTodoistProject,
  deleteIntegration,
  disableObsidian,
  disconnectTodoist,
  enableObsidian,
  getNotionOAuthUrl,
  getTodoistOAuthUrl,
  getTodoistProjects,
  listNotionDatabases,
  regenerateObsidianKey,
  selectNotionDatabase,
  setTodoistProject,
  testIntegrationConnection,
} from '@/lib/api';
import { trackEvent } from '@/lib/analytics';
import { connectionsLead, panelForPick, rowStatus, TARGET, type ConnectionKey, type Panel } from '@/lib/connections';
import { useApiToken } from '@/lib/useApiToken';
import { useConnections } from '@/lib/useConnections';
import { cn } from '@/lib/cn';
import { ConnectionRow, ErrorLine, StatusLine, mainButton, softTextButton, textButton } from './ConnectionRow';
import { AskPanel, KeyPanel, PickerPanel, type PickerChoice } from './Panels';

const messageOf = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);

const acts = 'mt-3.5 flex flex-wrap items-center gap-x-[22px] gap-y-2.5';
const group = 'mb-3 mt-10 font-display text-[15px] font-medium leading-none text-muted-foreground';

/** A text button, the default kind of action. `quiet` is the soft end: disconnecting, stopping. */
function link(label: string, onClick: () => void, opts: { quiet?: boolean; disabled?: boolean } = {}) {
  return (
    <button key={label} type="button" onClick={onClick} disabled={opts.disabled} className={opts.quiet ? softTextButton : textButton}>
      {label}
    </button>
  );
}

/** The one main action of an off or broken row. */
function main(label: string, onClick: () => void, opts: { disabled?: boolean; quiet?: boolean } = {}) {
  return (
    <Button key={label} variant={opts.quiet ? 'secondary' : 'primary'} className={mainButton} onClick={onClick} disabled={opts.disabled}>
      {label}
    </Button>
  );
}

export function ConnectionsView({ initialPanel = null, now }: { initialPanel?: Panel | null; now?: Date }) {
  const getToken = useApiToken();
  const { data, states, error, reload } = useConnections();
  const [panel, setPanel] = useState<Panel | null>(null);
  // The Obsidian key lives here and nowhere else; closing its panel drops it.
  const [obsidianKey, setObsidianKey] = useState<string | null>(null);
  const [busy, setBusy] = useState<ConnectionKey | null>(null);
  const [rowError, setRowError] = useState<{ key: ConnectionKey; message: string } | null>(null);
  const [said, setSaid] = useState<{ key: ConnectionKey; ok: boolean; text: string } | null>(null);

  function go(next: Panel | null) {
    if (next !== 'obsidian.key') setObsidianKey(null);
    setPanel(next);
    setRowError(null);
    setSaid(null);
  }

  // `initialPanel` (from ?pick=) opens once the states are known, and only where it still makes sense.
  const appliedPanel = useRef<Panel | null>(null);
  const ready = states !== null;
  useEffect(() => {
    if (!states || !initialPanel || initialPanel === appliedPanel.current) return;
    appliedPanel.current = initialPanel;
    const key = initialPanel.split('.')[0] as ConnectionKey;
    const allowed = initialPanel.endsWith('.db') || initialPanel === 'todoist.project' ? panelForPick(TARGET[key], states) : null;
    if (allowed === initialPanel) setPanel(initialPanel);
    // only the first time the states exist, or when the requested panel changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, initialPanel]);

  async function token(): Promise<string> {
    const t = await getToken();
    if (!t) throw new Error('You are signed out. Sign in again.');
    return t;
  }

  /** A row action: disables the row's buttons while it runs and shows a failure in the row. */
  async function run(key: ConnectionKey, fn: () => Promise<void>) {
    setBusy(key);
    setRowError(null);
    setSaid(null);
    try {
      await fn();
    } catch (err) {
      setRowError({ key, message: messageOf(err, 'Please try again') });
    } finally {
      setBusy(null);
    }
  }

  const connectOAuth = (key: 'notion' | 'todoist') =>
    run(key, async () => {
      const t = await token();
      const { authorization_url } = key === 'notion' ? await getNotionOAuthUrl(t) : await getTodoistOAuthUrl(t);
      trackEvent({ name: 'integration_setup_started', data: { service: key } });
      window.location.href = authorization_url;
    });

  const connectObsidian = () =>
    run('obsidian', async () => {
      const result = await enableObsidian(await token());
      trackEvent({ name: 'integration_setup_started', data: { service: 'obsidian' } });
      setObsidianKey(result.api_key);
      setPanel('obsidian.key');
      void reload();
    });

  const check = (key: 'notion' | 'ntodos') =>
    run(key, async () => {
      try {
        const result = await testIntegrationConnection(await token(), TARGET[key]);
        const title = result.details?.database_title;
        setSaid(
          result.success
            ? { key, ok: true, text: typeof title === 'string' && title ? `Notion answered. rMirror can write to ${title}.` : 'Notion answered.' }
            : { key, ok: false, text: `Notion did not answer: ${result.message}` },
        );
      } catch (err) {
        setSaid({ key, ok: false, text: `Notion did not answer: ${messageOf(err, 'the check failed')}` });
      }
    });

  const pickNotion = (type: 'notebooks' | 'todos') => async (choice: PickerChoice | { create: string }) => {
    const t = await token();
    if ('create' in choice) {
      await createNotionDatabase(t, choice.create, type);
      trackEvent({ name: 'notion_database_configured', data: { action: 'create' } });
    } else {
      await selectNotionDatabase(t, choice.id, type);
      trackEvent({ name: 'notion_database_configured', data: { action: 'select' } });
    }
    await reload();
    go(null);
  };

  const pickTodoist = async (choice: PickerChoice | { create: string }) => {
    const t = await token();
    const project = 'create' in choice ? await createTodoistProject(t, choice.create) : choice;
    await setTodoistProject(t, project.id, project.name);
    trackEvent({ name: 'todoist_project_configured', data: { project_id: project.id } });
    await reload();
    go(null);
  };

  const disconnect = (service: string, call: (t: string) => Promise<unknown>) => async () => {
    await call(await token());
    trackEvent({ name: 'integration_disconnected', data: { service } });
    await reload();
    go(null);
  };

  const loadNotion = async () => (await listNotionDatabases(await token())).map((d) => ({ id: d.id, name: d.title }));
  const loadTodoist = async () => {
    const projects = await getTodoistProjects(await token());
    // The inbox first, as the setup page has always preselected it
    return [...projects.filter((p) => p.is_inbox_project), ...projects.filter((p) => !p.is_inbox_project)].map((p) => ({
      id: p.id,
      name: p.name,
    }));
  };

  function panelFor(p: Panel): ReactNode {
    const close = () => go(null);
    const ask = (title: string, body: string, yes: string, no: string, onYes: () => Promise<void>) => (
      <AskPanel title={title} body={body} yes={yes} no={no} onYes={onYes} onNo={close} />
    );
    switch (p) {
      case 'notion.db':
        return (
          <PickerPanel
            title="Which Notion database should your pages go to?"
            note={states?.notion.phase === 'on' ? 'Pages already sent stay in the old database.' : 'You get here after allowing rMirror in Notion.'}
            what="Notion databases" load={loadNotion} current={null} freshName="rMirror" go="Use this database"
            onPick={pickNotion('notebooks')} onCancel={close}
          />
        );
      case 'ntodos.db':
        return (
          <PickerPanel
            title="Which Notion database should your todos go to?" note="Keep it separate from the one for pages."
            what="Notion databases" load={loadNotion} current={null} freshName="rMirror todos" go="Use this database"
            onPick={pickNotion('todos')} onCancel={close}
          />
        );
      case 'todoist.project':
        return (
          <PickerPanel
            title="Which Todoist project should your todos go to?"
            note={states?.todoist.phase === 'on' ? 'Todos already sent stay where they are.' : 'You get here after allowing rMirror in Todoist.'}
            what="Todoist projects" load={loadTodoist} current={data?.todoist?.project_id ?? null} freshName="reMarkable Notes" go="Use this project"
            onPick={pickTodoist} onCancel={close}
          />
        );
      case 'notion.off':
        return ask('Disconnect Notion?', 'Pages already in Notion stay there. New pages stop going to Notion.', 'Disconnect', 'Keep connected',
          disconnect('notion', (t) => deleteIntegration(t, 'notion')));
      case 'ntodos.off':
        return ask('Stop sending todos to Notion?', 'Todos already in Notion stay there.', 'Stop sending', 'Keep sending',
          disconnect('notion-todos', (t) => deleteIntegration(t, 'notion-todos')));
      case 'obsidian.off':
        return ask('Disconnect Obsidian?', 'The files already in your vault stay. The plugin stops fetching new pages.', 'Disconnect', 'Keep connected',
          disconnect('obsidian', disableObsidian));
      case 'todoist.off':
        return ask('Disconnect Todoist?', 'Tasks already in Todoist stay there. New todos stay in rMirror only.', 'Disconnect', 'Keep connected',
          disconnect('todoist', disconnectTodoist));
      case 'obsidian.renew':
        return ask('Make a new key?', 'The current key stops working. Obsidian fetches nothing until you paste in the new one.', 'Make a new key', 'Keep the current key',
          async () => {
            const result = await regenerateObsidianKey(await token());
            setObsidianKey(result.api_key);
            setPanel('obsidian.key');
          });
      case 'obsidian.key':
        return obsidianKey ? <KeyPanel apiKey={obsidianKey} onDone={() => go(null)} /> : null;
    }
  }

  if (error && !data) {
    return (
      <div className="max-w-[860px]">
        <h1 className="sr-only">Connections</h1>
        <p role="alert" className="text-sm text-status-wait">Couldn’t load your connections.</p>
        <button type="button" onClick={() => void reload()} className={cn(textButton, 'mt-2')}>Try again</button>
      </div>
    );
  }
  if (!data || !states) {
    return (
      <div role="status" aria-label="Loading connections" aria-busy="true" className="max-w-[860px]">
        <h1 className="sr-only">Connections</h1>
        <Skeleton className="mb-3 h-11 w-2/3 max-w-md" />
        <Skeleton className="mb-10 h-5 w-1/2 max-w-sm" />
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="mb-6 h-24 w-full" />
        ))}
      </div>
    );
  }

  const lead = connectionsLead(states);
  const phase = (k: ConnectionKey) => states[k].phase;
  const busyOn = (k: ConnectionKey) => busy === k;
  const notionOn = phase('notion') === 'on';

  const text = (children: ReactNode, off = false) => (
    <p className={cn('max-w-[620px] text-[17px] leading-[1.5]', off && 'text-muted-foreground')}>{children}</p>
  );
  const status = (key: ConnectionKey) => {
    const s = rowStatus(key, states, data, now);
    return <StatusLine tone={s.tone} label={s.label} facts={s.facts} />;
  };
  /** The open panel when this row owns it, else the actions; then the row's failure and answer. */
  const tail = (key: ConnectionKey, actions: ReactNode) => (
    <>
      {panel && panel.startsWith(`${key}.`) ? panelFor(panel) : actions ? <div className={acts}>{actions}</div> : null}
      {rowError?.key === key && <ErrorLine>{rowError.message}</ErrorLine>}
      {said?.key === key && (
        <p role="status" className={cn('mt-3 text-sm font-semibold', said.ok ? 'text-status-sent' : 'text-status-wait')}>{said.text}</p>
      )}
    </>
  );
  /** A row whose status request failed: no way to connect or disconnect until it answers. */
  const unknownRow = (key: ConnectionKey, name: string, offText: string) => (
    <ConnectionRow name={name}>
      {text(offText, true)}
      {status(key)}
      <div className={acts}>{link('Try again', () => void reload())}</div>
    </ConnectionRow>
  );

  const notionPhase = phase('notion');
  const notionRow = (
    <ConnectionRow name="Notion">
      {text(
        notionPhase === 'off' ? 'Each notebook becomes a page in a Notion database of your choice, and grows as you write.'
          : notionPhase === 'broken' ? 'rMirror can no longer reach your Notion. Pages are still transcribed and kept here.'
          : 'Each notebook is a page in your Notion database.',
        notionPhase === 'off',
      )}
      {status('notion')}
      {tail('notion',
        notionPhase === 'off' ? main('Connect Notion', () => void connectOAuth('notion'), { disabled: busyOn('notion') }) :
        notionPhase === 'half' ? [main('Choose a database', () => go('notion.db')), link('Disconnect', () => go('notion.off'), { quiet: true })] :
        notionPhase === 'on' ? [
          link('Change database', () => go('notion.db')),
          link('Check the connection', () => void check('notion'), { disabled: busyOn('notion') }),
          link('Disconnect', () => go('notion.off'), { quiet: true }),
        ] : [main('Reconnect Notion', () => void connectOAuth('notion'), { disabled: busyOn('notion') }), link('Disconnect', () => go('notion.off'), { quiet: true })],
      )}
    </ConnectionRow>
  );

  const obsidianPhase = phase('obsidian');
  const obsidianOff = 'The rMirror plugin in Obsidian saves each notebook as a Markdown file in your vault. You connect it with a key.';
  const obsidianRow = obsidianPhase === 'unknown' ? unknownRow('obsidian', 'Obsidian', obsidianOff) : (
    <ConnectionRow name="Obsidian">
      {text(obsidianPhase === 'on' ? 'The rMirror plugin in Obsidian saves each notebook as a Markdown file in your vault.' : obsidianOff, obsidianPhase !== 'on')}
      {status('obsidian')}
      {tail('obsidian',
        obsidianPhase === 'on'
          ? [link('Make a new key', () => go('obsidian.renew')), link('Disconnect', () => go('obsidian.off'), { quiet: true })]
          : main('Connect Obsidian', () => void connectObsidian(), { disabled: busyOn('obsidian') }),
      )}
    </ConnectionRow>
  );

  const todoistPhase = phase('todoist');
  const todoistOff = 'Each todo becomes a task in a Todoist project of your choice.';
  const projectName = data.todoist?.project_name;
  const todoistRow = todoistPhase === 'unknown' ? unknownRow('todoist', 'Todoist', todoistOff) : (
    <ConnectionRow name="Todoist">
      {todoistPhase === 'off' ? text(todoistOff, true)
        : todoistPhase === 'broken' ? text('rMirror can no longer reach your Todoist. Todos are still kept here.')
        : text(<>Each todo is a task in your Todoist project{todoistPhase === 'on' && projectName ? <> <b>{projectName}</b></> : null}. A box ticked on paper arrives as done.</>)}
      {status('todoist')}
      {tail('todoist',
        todoistPhase === 'off' ? main('Connect Todoist', () => void connectOAuth('todoist'), { disabled: busyOn('todoist') }) :
        todoistPhase === 'half' ? [main('Choose a project', () => go('todoist.project')), link('Disconnect', () => go('todoist.off'), { quiet: true })] :
        todoistPhase === 'on' ? [link('Change project', () => go('todoist.project')), link('Disconnect', () => go('todoist.off'), { quiet: true })] :
        [main('Reconnect Todoist', () => void connectOAuth('todoist'), { disabled: busyOn('todoist') }), link('Disconnect', () => go('todoist.off'), { quiet: true })],
      )}
    </ConnectionRow>
  );

  const ntodosPhase = phase('ntodos');
  const ntodosRow = (
    <ConnectionRow name="Notion">
      {ntodosPhase === 'off'
        ? text(`Todos get a Notion database of their own, apart from your pages.${notionOn ? '' : ' Connect Notion for pages first.'}`, true)
        : text('Each todo is a row in your Notion database.')}
      {status('ntodos')}
      {tail('ntodos',
        ntodosPhase === 'off' ? (notionOn ? main('Send todos to Notion', () => go('ntodos.db'), { quiet: true }) : null) :
        ntodosPhase === 'half' ? [main('Choose a database', () => go('ntodos.db')), link('Stop sending', () => go('ntodos.off'), { quiet: true })] :
        ntodosPhase === 'on' ? [
          link('Change database', () => go('ntodos.db')),
          link('Check the connection', () => void check('ntodos'), { disabled: busyOn('ntodos') }),
          link('Stop sending', () => go('ntodos.off'), { quiet: true }),
        ] : link('Stop sending', () => go('ntodos.off'), { quiet: true }),
      )}
    </ConnectionRow>
  );

  return (
    <div className="max-w-[860px]">
      {error && (
        <p role="alert" className="mb-4 text-sm text-status-wait">
          Couldn’t refresh your connections.{' '}
          <button type="button" onClick={() => void reload()} className={textButton}>Try again</button>
        </p>
      )}
      <h1 className="mb-2 font-display text-[32px] font-bold leading-none tracking-[-0.035em] text-foreground sm:text-[44px]">
        {lead.headline}
      </h1>
      <p className="mb-2 text-[16.5px] text-muted-foreground sm:text-lg">{lead.line}</p>

      <h3 className={group}>Pages <span className="ml-2 font-normal">Sent as soon as they are transcribed</span></h3>
      {notionRow}
      {obsidianRow}
      <h3 className={group}>Todos <span className="ml-2 font-normal">Lines you wrote with a box in front</span></h3>
      {todoistRow}
      {ntodosRow}
      <p className="mt-7 text-[14.5px] text-muted-foreground">Readwise, for highlights, is planned and not built yet.</p>
    </div>
  );
}
