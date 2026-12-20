import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../lib/api', async (orig) => ({
  ...(await orig<typeof import('../../lib/api')>()),
  deleteNotebook: vi.fn().mockRejectedValue(new Error('Server said no')),
}));

import { DeleteNotebookModal } from '../../components/DeleteNotebookModal';

describe('DeleteNotebookModal', () => {
  it('shows a failed delete in the status colour, not a second red', async () => {
    render(
      <DeleteNotebookModal
        isOpen
        onClose={vi.fn()}
        notebook={{ id: 1, visible_name: 'Kitchen', page_count: 3 }}
        hasNotion={false}
        getToken={async () => 'tok'}
        onDeleted={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Delete for good' }));
    const line = await screen.findByText('Server said no');
    expect(line).toHaveClass('text-status-wait');
    expect(line.className).not.toMatch(/destructive/);
  });
});
