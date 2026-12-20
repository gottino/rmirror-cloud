/**
 * Markdown markers removed for display: search snippets, card and list previews, and the
 * transcript body on screen. The stored text (Copy as Markdown, exports, connections) is never
 * changed by anything here.
 */

const isWord = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);
const isSpace = (c: string | undefined) => c === undefined || /\s/.test(c);
const TODO_BOX = /^[-*+] \[[ xX]\] ?/;

/** Text without `#`, `*`, `_`, backtick and leading `- [ ]` markers; `map[i]` is the raw index of kept char i. */
export function stripMarkers(raw: string): { text: string; map: number[] } {
  const keep: string[] = [];
  const map: number[] = [];
  let i = 0;
  while (i < raw.length) {
    const c = raw[i];
    const prev = raw[i - 1];
    const atLineStart = i === 0 || prev === '\n';

    // "- [ ] " / "- [x] " at the start of a line
    if (atLineStart || (isSpace(prev) && !isWord(prev))) {
      const box = TODO_BOX.exec(raw.slice(i));
      if (box && (atLineStart || /^\s*$/.test(raw.slice(raw.lastIndexOf('\n', i - 1) + 1, i)))) {
        i += box[0].length;
        continue;
      }
    }
    // A heading run: "#" .. "######" after a line start or a space, followed by a space
    if (c === '#' && (atLineStart || isSpace(prev))) {
      let end = i;
      while (raw[end] === '#' && end - i < 6) end++;
      if (end === raw.length || raw[end] === ' ') {
        i = end < raw.length ? end + 1 : end;
        continue;
      }
    }
    if (c === '*' || c === '`') {
      i++;
      continue;
    }
    // Underscores mark emphasis unless they sit between two word characters (snake_case)
    if (c === '_') {
      let end = i;
      while (raw[end] === '_') end++;
      if (!(isWord(prev) && isWord(raw[end]))) {
        i = end;
        continue;
      }
    }
    keep.push(c);
    map.push(i);
    i++;
  }
  return { text: keep.join(''), map };
}

/** A search snippet without markers, its highlights moved onto the stripped text. */
export function stripSnippet(snippet: { text: string; highlights: [number, number][] }): {
  text: string;
  highlights: [number, number][];
} {
  const { text, map } = stripMarkers(snippet.text);
  const highlights: [number, number][] = [];
  for (const [start, end] of snippet.highlights) {
    let from = 0;
    while (from < map.length && map[from] < start) from++;
    let to = from;
    while (to < map.length && map[to] < end) to++;
    if (to > from) highlights.push([from, to]);
  }
  return { text, highlights };
}

// Mirrors backend/app/services/page_title.py (derive_title, _clean_heading) and
// the date lines of backend/app/processors/todo_extractor.py (parse_date_line).
const HEADING_RE = /^#{1,3}\s+(.+)$/;
const DATE = String.raw`(\d{1,2})[-./](\d{1,2})[-./](\d{4}|\d{2})`;
const LABELLED_DATE_RE = new RegExp(String.raw`^(?:#{1,6}\s*)?\**\s*date\s*:\s*\**\s*` + DATE + String.raw`(?![\p{L}\p{N}_])`, 'iu');
const BARE_DATE_RE = new RegExp(String.raw`^(?:#{1,6}\s*)?\**\s*` + DATE + String.raw`\s*\**$`, 'u');

/** True if the line is a date line: "**Date: dd-mm-yyyy**", or a bare valid date. */
export function isDateLine(line: string): boolean {
  const match = LABELLED_DATE_RE.exec(line.trim()) ?? BARE_DATE_RE.exec(line.trim());
  if (!match) return false;
  const day = Number(match[1]);
  const month = Number(match[2]);
  let year = Number(match[3]);
  if (year < 100) year += 2000;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

/** A heading's text cleaned the way the backend cleans it for the page title. */
export function cleanHeading(text: string): string {
  return text
    .replace(/\s+#+\s*$/, '')
    .replace(/\*\*|__|~~|`/g, '')
    .replace(/(?<![\p{L}\p{N}_])[*_]|[*_](?![\p{L}\p{N}_])/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The transcript as shown on screen: without a wrapping code fence, and
 * without the heading the page title was taken from (the title is shown above
 * it). That heading is the first level 1 to 3 heading that is not a date
 * line, as the backend derives it; it is dropped only when it equals the
 * title. Lists, tasks, bold lines and deeper headings are never dropped. Copy
 * and exports use the full text.
 */
export function transcriptForDisplay(markdown: string, title: string | null | undefined): string {
  const body = markdown.replace(/^```\w*\n?/, '').replace(/\n?```$/, '');
  const wanted = title?.trim();
  if (!wanted) return body;
  const lines = body.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const match = HEADING_RE.exec(lines[i].trimEnd());
    if (!match) continue;
    const heading = cleanHeading(match[1]);
    if (!heading || isDateLine(heading)) continue;
    if (heading.toLowerCase() !== wanted.toLowerCase()) return body;
    const rest = [...lines.slice(0, i), ...lines.slice(i + 1)].join('\n');
    return i === 0 ? rest.replace(/^\s*\n/, '') : rest;
  }
  return body;
}
