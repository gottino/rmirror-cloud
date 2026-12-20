import { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { Badge, Button, buttonClasses, Card, CardInset, CardTitle, Input, Modal, PageHeader } from '../../../components/ui';

describe('Button', () => {
  it('defaults to a secondary button of type "button"', () => {
    render(<Button>Cancel</Button>);
    const button = screen.getByRole('button', { name: 'Cancel' });
    expect(button).toHaveAttribute('type', 'button');
    expect(button.className).toContain('border-input');
  });

  it('uses the primary tokens, not raw terracotta', () => {
    render(<Button variant="primary">Connect Notion</Button>);
    const { className } = screen.getByRole('button');
    expect(className).toContain('bg-primary');
    expect(className).toContain('text-primary-foreground');
    expect(className).not.toMatch(/#|terracotta/);
  });

  it('does not fire onClick when disabled', () => {
    const onClick = vi.fn();
    render(<Button disabled onClick={onClick}>Save</Button>);
    fireEvent.click(screen.getByRole('button'));
    expect(onClick).not.toHaveBeenCalled();
  });

  it('gates the danger hover on enabled and styles danger-soft as an outline', () => {
    expect(buttonClasses('danger')).toContain('enabled:hover:brightness-90');
    expect(buttonClasses('danger-soft')).toMatch(/border-input.*text-status-wait/);
  });

  it('shares its classes with non-button elements', () => {
    expect(buttonClasses('danger', 'sm', 'w-full')).toMatch(/bg-status-wait.*px-3.*w-full/);
  });
});

describe('Card', () => {
  it('renders a titled surface', () => {
    render(
      <Card data-testid="card">
        <CardTitle>Data export</CardTitle>
      </Card>,
    );
    expect(screen.getByRole('heading', { level: 3, name: 'Data export' })).toBeInTheDocument();
    expect(screen.getByTestId('card').className).toContain('bg-card');
    expect(screen.getByTestId('card').className).not.toContain('shadow');
  });

  it('renders an inset without border or shadow', () => {
    render(<CardInset data-testid="inset" />);
    expect(screen.getByTestId('inset').className).toContain('bg-muted');
    expect(screen.getByTestId('inset').className).not.toMatch(/border|shadow/);
  });
});

describe('Badge', () => {
  it('uses the status colours for success', () => {
    render(<Badge tone="success">Sent</Badge>);
    expect(screen.getByText('Sent').className).toContain('bg-status-sent-bg');
    expect(screen.getByText('Sent').className).toContain('text-status-sent');
  });

  it('is never upper case, solid or not', () => {
    render(<Badge tone="success" solid>Active</Badge>);
    expect(screen.getByText('Active').className).not.toMatch(/uppercase|tracking-wider/);
  });

  it('keeps warning neutral, soft and solid', () => {
    render(<><Badge tone="warning">Pending</Badge><Badge tone="warning" solid>Soon</Badge></>);
    expect(screen.getByText('Pending').className).toContain('text-muted-foreground');
    expect(screen.getByText('Soon').className).toContain('bg-secondary');
    expect(screen.getByText('Pending').className + screen.getByText('Soon').className).not.toContain('status-wait');
  });

  it('uses terracotta text for a problem', () => {
    render(<Badge tone="danger">Failed</Badge>);
    expect(screen.getByText('Failed').className).toContain('text-status-wait');
  });

  it('hides the decorative dot from assistive technology', () => {
    const { container } = render(<Badge tone="danger" dot>Failed</Badge>);
    expect(container.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });
});

describe('Input', () => {
  it('connects the label to the field', () => {
    render(<Input label="Vault path" defaultValue="Notes" />);
    expect(screen.getByLabelText('Vault path')).toHaveValue('Notes');
  });

  it('keeps a hairline border and leaves focus to the global outline', () => {
    render(<Input label="Search" />);
    expect(screen.getByLabelText('Search').className).toContain('border-input');
    expect(screen.getByLabelText('Search').className).not.toMatch(/ring|outline-none/);
  });

  it('describes the field with its help text', () => {
    render(<Input label="Search" help="Searches titles and text." />);
    expect(screen.getByLabelText('Search')).toHaveAccessibleDescription('Searches titles and text.');
  });

  it('marks the field invalid and shows the error instead of the help', () => {
    render(<Input label="Vault path" help="A folder name." error="Enter a folder name without slashes." />);
    const input = screen.getByLabelText('Vault path');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Enter a folder name without slashes.');
    expect(screen.queryByText('A folder name.')).toBeNull();
    // The problem colour is the status token, not a second red
    expect(input).toHaveClass('border-status-wait');
    expect(screen.getByText('Enter a folder name without slashes.')).toHaveClass('text-status-wait');
  });
});

describe('Modal', () => {
  function Harness({ dismissible = true, onClose = () => {} }: { dismissible?: boolean; onClose?: () => void }) {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Open</button>
        <Modal
          open={open}
          dismissible={dismissible}
          onClose={() => {
            onClose();
            setOpen(false);
          }}
          title="Delete notebook?"
          actions={
            <>
              <Button variant="ghost">Cancel</Button>
              <Button variant="danger">Delete notebook</Button>
            </>
          }
        >
          This cannot be undone.
        </Modal>
      </>
    );
  }

  it('renders nothing while closed', () => {
    render(<Harness />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('is a labelled modal dialog and moves focus inside', () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('Open'));
    const dialog = screen.getByRole('dialog', { name: 'Delete notebook?' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
  });

  it('closes on Escape and returns focus to the trigger', () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    const trigger = screen.getByText('Open');
    trigger.focus();
    fireEvent.click(trigger);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it('keeps Tab inside the dialog', () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('Open'));
    const last = screen.getByRole('button', { name: 'Delete notebook' });
    last.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(last).toHaveFocus();
  });

  it('ignores Escape and outside clicks when not dismissible', () => {
    const onClose = vi.fn();
    render(<Harness dismissible={false} onClose={onClose} />);
    fireEvent.click(screen.getByText('Open'));
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByRole('dialog').parentElement!);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('closes on a click outside but not inside', () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    fireEvent.click(screen.getByText('Open'));
    fireEvent.click(screen.getByRole('dialog'));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('dialog').parentElement!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('PageHeader', () => {
  it('renders the page title as the only h1, with subtitle and action', () => {
    render(<PageHeader title="Integrations" subtitle="Connect your notebooks" action={<Button>Sync now</Button>} />);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Integrations');
    expect(screen.getByText('Connect your notebooks')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sync now' })).toBeInTheDocument();
    expect(screen.getByRole('banner').className).not.toMatch(/sticky|border-b/);
  });
});
