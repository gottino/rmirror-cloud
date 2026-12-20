import { describe, it, expect } from 'vitest';
import { stripMarkers, stripSnippet, transcriptForDisplay } from '@/lib/markdownText';

describe('stripMarkers', () => {
  it('drops heading, bold, italic and code markers', () => {
    expect(stripMarkers('# Handoff checklist **Date: 14 Nov**').text).toBe('Handoff checklist Date: 14 Nov');
    expect(stripMarkers('see `npm test` and _this_ and *that*').text).toBe('see npm test and this and that');
  });

  it('drops a heading run in the middle of a one-line preview, but not a hash inside a word or number', () => {
    expect(stripMarkers('Intro ## Notes on oak').text).toBe('Intro Notes on oak');
    expect(stripMarkers('issue #12 and C# code').text).toBe('issue #12 and C# code');
  });

  it('keeps underscores inside words', () => {
    expect(stripMarkers('the snake_case name and __bold__').text).toBe('the snake_case name and bold');
  });

  it('drops the leading todo box', () => {
    expect(stripMarkers('- [ ] buy oak\n- [x] sand floor').text).toBe('buy oak\nsand floor');
  });

  it('maps every kept character to its raw index', () => {
    const { text, map } = stripMarkers('**ab** c');
    expect(text).toBe('ab c');
    expect(map).toEqual([2, 3, 6, 7]);
  });
});

describe('stripSnippet', () => {
  it('moves a highlight that comes after stripped characters', () => {
    const raw = '# Floor **Date: 3 Dec** three oak samples';
    const at = raw.indexOf('oak');
    const out = stripSnippet({ text: raw, highlights: [[at, at + 3]] });
    expect(out.text).toBe('Floor Date: 3 Dec three oak samples');
    const [[s, e]] = out.highlights;
    expect(out.text.slice(s, e)).toBe('oak');
  });

  it('shrinks a highlight that covers markers to its text, and drops one that covers only markers', () => {
    const raw = 'a **oak** b';
    const out = stripSnippet({ text: raw, highlights: [[2, 9], [0, 0]] });
    expect(out.text).toBe('a oak b');
    expect(out.highlights).toEqual([[2, 5]]);
  });
});

describe('transcriptForDisplay', () => {
  it('drops a first heading that repeats the title (markers aside)', () => {
    expect(transcriptForDisplay('# Feedback notes\n\nBody text', 'Feedback notes')).toBe('Body text');
    expect(transcriptForDisplay('# **Call with _Marta_**\nBody', 'Call with Marta')).toBe('Body');
  });

  // The title is derived by backend/app/services/page_title.py#derive_title: the
  // first heading (levels 1 to 3) that is not a date line, cleaned by _clean_heading
  it('finds the title heading after the date line and rule, as the backend does', () => {
    const text = '**Date: 16-11-2026**\n---\n## Worktop samples\nOak, oiled';
    expect(transcriptForDisplay(text, 'Worktop samples')).toBe('**Date: 16-11-2026**\n---\nOak, oiled');
  });

  it('skips a date heading and matches a heading cleaned like the backend cleans it', () => {
    const text = '## 20-11-2026\n### `Plan` ~~old~~ new, 21-11-2026 ##\nBody';
    expect(transcriptForDisplay(text, 'Plan old new, 21-11-2026')).toBe('## 20-11-2026\nBody');
  });

  it('never drops a list item or task, even when its text is the title', () => {
    expect(transcriptForDisplay('* Feedback notes\nBody', 'Feedback notes')).toBe('* Feedback notes\nBody');
    expect(transcriptForDisplay('- [ ] Feedback notes\nBody', 'Feedback notes')).toBe('- [ ] Feedback notes\nBody');
    expect(transcriptForDisplay('**Feedback notes**\nBody', 'Feedback notes')).toBe('**Feedback notes**\nBody');
  });

  it('keeps a heading deeper than level 3, which is never the title', () => {
    expect(transcriptForDisplay('#### Feedback notes\nBody', 'Feedback notes')).toBe('#### Feedback notes\nBody');
  });

  it('keeps a first line that only resembles the title', () => {
    expect(transcriptForDisplay('# Feedback notes 2\nBody', 'Feedback notes')).toBe('# Feedback notes 2\nBody');
    expect(transcriptForDisplay('# Feedback\nBody', 'Feedback notes')).toBe('# Feedback\nBody');
  });

  it('keeps everything without a title', () => {
    expect(transcriptForDisplay('# Feedback notes\nBody', null)).toBe('# Feedback notes\nBody');
    expect(transcriptForDisplay('**Date: 16-11-2026**\n# Feedback notes\nBody', '')).toBe('**Date: 16-11-2026**\n# Feedback notes\nBody');
  });

  it('drops a wrapping code fence', () => {
    expect(transcriptForDisplay('```markdown\n# Title\nBody\n```', null)).toBe('# Title\nBody');
  });
});
