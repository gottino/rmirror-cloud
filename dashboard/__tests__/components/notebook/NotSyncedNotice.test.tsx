import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { NotSyncedNotice } from '../../../components/notebook/NotSyncedNotice';

describe('NotSyncedNotice', () => {
  it('says how many pages are still on the tablet', () => {
    render(<NotSyncedNotice totalPages={10} notSyncedCount={3} />);
    expect(screen.getByRole('status')).toHaveTextContent('3 pages are still on your reMarkable.');
  });

  it('uses the singular for one page', () => {
    render(<NotSyncedNotice totalPages={10} notSyncedCount={1} />);
    expect(screen.getByRole('status')).toHaveTextContent('1 page is still on your reMarkable.');
  });

  it('renders nothing when every page is synced', () => {
    const { container } = render(<NotSyncedNotice totalPages={10} notSyncedCount={0} />);
    expect(container).toBeEmptyDOMElement();
  });
});
