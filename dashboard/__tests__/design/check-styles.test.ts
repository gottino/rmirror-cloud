import { describe, it, expect } from 'vitest';
import { checkSource, checkAll } from '../../design/check-styles.mjs';

const ids = (source: string) => checkSource(source).map((problem: { id: string }) => problem.id);

describe('design lint (design/check-styles.mjs)', () => {
  it('accepts token classes and layout-only inline styles', () => {
    expect(ids('<div className="bg-card text-muted-foreground border-border" />')).toEqual([]);
    expect(ids('<div className="h-2 bg-status-wait" style={{ width: `${percent}%` }} />')).toEqual([]);
    expect(ids('<a href="#features" id="x">Features</a>')).toEqual([]);
  });

  it('rejects hex and rgb colour literals', () => {
    expect(ids(`const c = '#c85a54';`)).toEqual(['hex']);
    expect(ids(`const c = 'rgba(0, 0, 0, 0.5)';`)).toEqual(['rgb']);
  });

  it('rejects colour in an inline style, on one line or several', () => {
    expect(ids(`<p style={{ color: 'var(--warm-gray)' }} />`)).toEqual(['inline-colour']);
    expect(ids(`<p style={{ margin: 0, backgroundColor: active ? a : b }} />`)).toEqual(['inline-colour']);
    expect(ids(['<div', '  style={{', '    padding: 4,', "    border: '1px solid var(--border)',", '  }}', '/>'].join('\n'))).toEqual([
      'inline-colour',
    ]);
  });

  it('rejects colour set through element.style in a handler', () => {
    expect(ids(`onMouseEnter={(e) => { e.currentTarget.style.borderColor = x; }}`)).toEqual(['style-mutation']);
  });

  it("rejects Tailwind's stock palette", () => {
    expect(ids('<p className="text-gray-500 hover:bg-red-50" />')).toEqual(['stock-palette']);
  });

  it('rejects brand-named colour tokens', () => {
    expect(ids('<div className="bg-terracotta-light text-sage-deep" />')).toEqual(['brand-token']);
    expect(ids('<div className="border-warm-gray" />')).toEqual(['brand-token']);
    expect(ids('<div className="bg-status-wait text-status-sent" />')).toEqual([]);
  });

  it('lets a line opt out with a reason', () => {
    expect(ids(`const brand = '#7c3aed'; // design-lint: allow partner brand colour`)).toEqual([]);
  });

  it('finds nothing in app/ and components/', () => {
    expect(checkAll().map((p: { file: string; line: number; id: string }) => `${p.file}:${p.line} ${p.id}`)).toEqual([]);
  });
});
