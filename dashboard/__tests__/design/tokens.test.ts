import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import tokens from '../../design/tokens.json';
import contrast from '../../design/contrast-pairs.json';
import { renderTokensCss, renderEmailTokens, resolveColor, OUTPUT, EMAIL_OUTPUT } from '../../design/build-tokens.mjs';

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe('design tokens', () => {
  it('app/tokens.css matches design/tokens.json (run `npm run tokens` if this fails)', () => {
    expect(readFileSync(OUTPUT, 'utf8')).toBe(renderTokensCss(tokens));
  });

  it('the backend email tokens match design/tokens.json (run `npm run tokens` if this fails)', () => {
    expect(readFileSync(EMAIL_OUTPUT, 'utf8')).toBe(renderEmailTokens(tokens));
  });

  it('has unique token names across colour, spacing, radius and shadow', () => {
    const names = [tokens.color, tokens.spacing, tokens.radius, tokens.shadow].flatMap((family) =>
      family.tokens.map((t) => t.name),
    );
    expect(names.filter((name, i) => names.indexOf(name) !== i)).toEqual([]);
  });

  it('resolves every colour alias to a literal value', () => {
    for (const token of tokens.color.tokens) {
      expect(resolveColor(tokens, token.name), token.name).toMatch(/^(#[0-9a-f]{6}|rgba\()/);
    }
  });

  it('gives every token a usage note', () => {
    const all = [tokens.color, tokens.spacing, tokens.radius, tokens.shadow].flatMap((f) => f.tokens);
    expect(all.filter((t) => !t.usage).map((t) => t.name)).toEqual([]);
  });

  it.each(contrast.pairs)('$fg on $bg meets $min:1', ({ fg, bg, min }) => {
    const ratio = contrastRatio(resolveColor(tokens, fg), resolveColor(tokens, bg));
    expect(ratio).toBeGreaterThanOrEqual(min);
  });
});
