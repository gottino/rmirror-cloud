// Fails when a page or component sets colour outside the design tokens.
//   npm run lint:design
// Colour comes from token classes (bg-primary, text-muted-foreground, …), see
// design/tokens.json. This check rejects, in app/ and components/:
//   1. hex colour literals
//   2. colour set through an inline style or through element.style in a handler
//   3. Tailwind's stock palette (text-gray-500, bg-red-50, …)
//   4. brand-named colour tokens (bg-terracotta-light, text-sage-deep, …)
// EXEMPT lists the files that are not checked. A line may opt out with a
// trailing comment: // design-lint: allow <reason>
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOTS = ['app', 'components'];
// The landing page and its window frame keep the six brand tokens; the styleguide
// renders tokens by name, which needs inline styles.
export const EXEMPT = ['app/page.tsx', 'components/MacWindowFrame.tsx', 'app/styleguide/page.tsx'];

const COLOUR_PROPS =
  'color|background|backgroundColor|backgroundImage|border(?:Top|Right|Bottom|Left)?(?:Color)?|' +
  'outline|outlineColor|boxShadow|textShadow|fill|stroke|accentColor|caretColor|textDecorationColor';

const RULES = [
  { id: 'hex', message: 'hex colour literal; use a token class', pattern: /#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b(?![\w-])/ },
  { id: 'rgb', message: 'rgb()/hsl() colour literal; use a token class', pattern: /\b(?:rgba?|hsla?)\(/ },
  { id: 'style-mutation', message: 'colour set on element.style; use a hover:/focus: class', pattern: new RegExp(`\\.style\\.(?:${COLOUR_PROPS}|transform)\\s*=`) },
  { id: 'stock-palette', message: "Tailwind's stock palette; use a token class", pattern: /\b(?:bg|text|border|ring|divide|outline|decoration|fill|stroke|from|via|to|placeholder|accent|caret|shadow)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/ },
  { id: 'brand-token', message: 'brand-named colour token; use a semantic token', pattern: /\b(?:bg|text|border|ring|divide|outline|decoration|fill|stroke|from|via|to|placeholder|accent|caret|shadow)-(?:terracotta|amber|sage|soft-cream|warm-)/ },
];
const STYLE_PROP = new RegExp(`(?:^|[{,\\s])(?:${COLOUR_PROPS})\\s*:`);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(tsx|jsx)$/.test(name)) out.push(full);
  }
  return out;
}

/** Problems in one file's source: [{ line, id, message, text }]. */
export function checkSource(source) {
  const problems = [];
  const lines = source.split('\n');
  let inStyle = 0; // brace depth inside a style={{ … }} prop, 0 when outside
  lines.forEach((text, index) => {
    const allowed = /design-lint:\s*allow/.test(text);
    const report = (id, message) => {
      if (!allowed) problems.push({ line: index + 1, id, message, text: text.trim() });
    };
    for (const rule of RULES) if (rule.pattern.test(text)) report(rule.id, rule.message);

    // Walk the line to know which part of it sits inside a style={{ … }} prop.
    let rest = text;
    let styleText = '';
    while (rest.length) {
      if (inStyle === 0) {
        const start = rest.search(/style=\{\{/);
        if (start === -1) break;
        rest = rest.slice(start + 'style={{'.length);
        inStyle = 2;
      }
      let i = 0;
      for (; i < rest.length && inStyle > 0; i += 1) {
        if (rest[i] === '{') inStyle += 1;
        else if (rest[i] === '}') inStyle -= 1;
      }
      styleText += ` ${rest.slice(0, i)}`;
      rest = rest.slice(i);
    }
    if (styleText && STYLE_PROP.test(styleText)) report('inline-colour', 'colour in an inline style; use a token class');
  });
  return problems;
}

export function checkAll() {
  const results = [];
  for (const dir of ROOTS) {
    for (const file of walk(path.join(root, dir))) {
      const relative = path.relative(root, file).split(path.sep).join('/');
      if (EXEMPT.includes(relative)) continue;
      for (const problem of checkSource(readFileSync(file, 'utf8'))) results.push({ file: relative, ...problem });
    }
  }
  return results;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problems = checkAll();
  for (const p of problems) console.log(`${p.file}:${p.line}  ${p.id}  ${p.message}\n    ${p.text.slice(0, 140)}`);
  if (problems.length) {
    console.log(`\n${problems.length} design-token problem(s). See design/check-styles.mjs for the rules.`);
    process.exit(1);
  }
  console.log('Design tokens: no colour set outside the tokens.');
}
