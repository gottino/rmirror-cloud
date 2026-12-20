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

/**
 * The transcript as shown under a page heading: without a wrapping code fence, and without a
 * first line that repeats the page's title (compared without markers, whitespace or case).
 */
export function transcriptForDisplay(markdown: string, title: string | null | undefined): string {
  const body = markdown.replace(/^```\w*\n?/, '').replace(/\n?```$/, '');
  const wanted = title?.trim().toLowerCase();
  if (!wanted) return body;
  const lines = body.split('\n');
  const first = lines.findIndex((line) => line.trim() !== '');
  if (first === -1) return body;
  if (stripMarkers(lines[first]).text.trim().toLowerCase() !== wanted) return body;
  return lines.slice(first + 1).join('\n').replace(/^\s*\n/, '');
}
