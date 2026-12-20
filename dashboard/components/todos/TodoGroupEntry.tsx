'use client';

import Link from 'next/link';
import type { TodoPageGroup, TodoStatus } from '@/lib/api';
import { groupDate, groupHeading, pageHref, visibleTodos } from '@/lib/todos';
import { SentTo } from '@/components/SentTo';
import { cn } from '@/lib/cn';

export interface TodoGroupEntryProps {
  group: TodoPageGroup;
  tab: TodoStatus;
  /** Todos ticked in this view: they stay in the open tab until it is left. */
  sticky: ReadonlySet<number>;
  onTick: (id: number, completed: boolean) => void;
  now?: Date;
}

/** The todos written on one page, with where they went and a link back to the page. */
export function TodoGroupEntry({ group, tab, sticky, onTick, now = new Date() }: TodoGroupEntryProps) {
  const todos = visibleTodos(group, tab, sticky);
  if (todos.length === 0) return null;

  const { notebook, title, meta } = groupHeading(group);
  const href = pageHref(group);

  return (
    <article className="block border-b border-border pb-[22px] pt-[18px] sm:grid sm:grid-cols-[64px_minmax(0,1fr)] sm:pb-[26px] sm:pt-[22px]">
      <time
        dateTime={group.last_todo_at}
        className="float-right text-sm tabular-nums text-muted-foreground sm:float-none sm:pt-1"
      >
        {groupDate(group, now)}
      </time>
      <div className="min-w-0">
        <h2 className="mb-2.5 flex flex-wrap items-baseline gap-x-[9px] gap-y-1 font-display text-[22px] font-bold leading-[1.15] tracking-[-0.02em] text-foreground sm:text-[25px]">
          <Link
            href={href}
            className={cn('hover:underline hover:underline-offset-4', title ? 'font-medium text-muted-foreground' : 'text-foreground')}
          >
            {notebook}
          </Link>
          {' '}
          {title && (
            <>
              <i aria-hidden="true" className="font-medium not-italic text-muted-foreground">·</i>
              {' '}
              <b>{title}</b>
            </>
          )}
          {meta && <span className="text-[14.5px] font-normal tracking-normal text-muted-foreground">{meta}</span>}
        </h2>

        <div>
          {todos.map((todo) => (
            <button
              key={todo.id}
              type="button"
              role="checkbox"
              aria-checked={todo.completed}
              onClick={() => onTick(todo.id, !todo.completed)}
              className={cn(
                'group/tick flex w-full items-baseline gap-[11px] py-[9px] text-left text-[17px] leading-[1.45] sm:py-[5px]',
                todo.completed ? 'text-muted-foreground line-through' : 'text-foreground'
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'h-[15px] w-[15px] flex-none translate-y-[2px] rounded-[4px] border-[1.5px] border-foreground',
                  todo.completed ? 'bg-foreground' : 'group-hover/tick:bg-secondary'
                )}
              />
              <span>{todo.text}</span>
            </button>
          ))}
        </div>

        <div className="mt-3.5 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-sm">
          <SentTo names={group.sent_to} variant="line" />
          <Link
            href={href}
            className="underline underline-offset-4 hover:text-muted-foreground max-sm:basis-full max-sm:pt-1.5 sm:ml-auto"
          >
            Go to the page
          </Link>
        </div>
      </div>
    </article>
  );
}
