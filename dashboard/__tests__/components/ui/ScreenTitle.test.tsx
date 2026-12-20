import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'fs';
import path from 'path';
import { ScreenTitle } from '../../../components/ui';

const root = path.resolve(__dirname, '../../..');
// Standalone pages outside the signed-in app keep their own titles
const OWN_TITLE = new Set(['app/page.tsx', 'components/LandingPage.tsx', 'app/agent/page.tsx', 'app/sign-up/[[...sign-up]]/page.tsx']);

function files(dir: string): string[] {
  return readdirSync(path.join(root, dir)).flatMap((name) => {
    const rel = path.join(dir, name);
    if (statSync(path.join(root, rel)).isDirectory()) return rel.includes('legal') ? [] : files(rel);
    return rel.endsWith('.tsx') ? [rel] : [];
  });
}

describe('ScreenTitle', () => {
  it('is the one h1 style: display face, the h1 token, the display token from sm', () => {
    render(<ScreenTitle className="mb-2">Todos</ScreenTitle>);
    const h1 = screen.getByRole('heading', { level: 1, name: 'Todos' });
    expect(h1).toHaveClass('font-display', 'text-h1', 'sm:text-display', 'text-foreground', 'mb-2');
  });

  it('is used by every screen: no other visible h1 is styled by hand', () => {
    const offenders = [...files('app'), ...files('components')]
      .filter((f) => !OWN_TITLE.has(f) && f !== 'components/ui/ScreenTitle.tsx')
      .filter((f) => /<h1 className="(?![^"]*sr-only)/.test(readFileSync(path.join(root, f), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
