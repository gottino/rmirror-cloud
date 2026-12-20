import { render } from '@testing-library/react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';

vi.mock('next/script', () => ({
  default: (props: Record<string, unknown>) => React.createElement('script', { ...props, strategy: undefined }),
}));

import { UmamiScript } from '../../components/UmamiScript';

afterEach(() => { vi.unstubAllEnvs(); });

describe('UmamiScript', () => {
  it('tells the tracker to leave the query string out (search text, OAuth codes)', () => {
    vi.stubEnv('NEXT_PUBLIC_UMAMI_WEBSITE_ID', 'site');
    vi.stubEnv('NEXT_PUBLIC_UMAMI_URL', 'https://stats.example');
    const { container } = render(<UmamiScript />);
    const tag = container.querySelector('script')!;
    expect(tag).toHaveAttribute('data-exclude-search', 'true');
    expect(tag).toHaveAttribute('data-website-id', 'site');
    expect(tag).toHaveAttribute('src', 'https://stats.example/script.js');
  });

  it('renders nothing without a website id', () => {
    vi.stubEnv('NEXT_PUBLIC_UMAMI_WEBSITE_ID', '');
    const { container } = render(<UmamiScript />);
    expect(container.querySelector('script')).toBeNull();
  });
});
