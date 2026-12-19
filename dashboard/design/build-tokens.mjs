// Generates app/tokens.css and the backend's email tokens
// (backend/app/templates/email/tokens.json) from design/tokens.json.
//   npm run tokens          write the files
//   npm run tokens -- --check   exit 1 if a committed file is out of date
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SOURCE = path.join(root, 'design', 'tokens.json');
export const OUTPUT = path.join(root, 'app', 'tokens.css');

const ALIAS = /^\{([A-Za-z0-9_.-]+)\}$/;

/** A token value as CSS: `{other}` becomes `var(--other)`. */
export function cssValue(value) {
  const alias = ALIAS.exec(value);
  return alias ? `var(--${alias[1]})` : value;
}

/** Follow aliases until a literal value is reached. */
export function resolveColor(tokens, name, seen = new Set()) {
  const token = tokens.color.tokens.find((t) => t.name === name);
  if (!token) throw new Error(`Unknown colour token: ${name}`);
  const alias = ALIAS.exec(token.value);
  if (!alias) return token.value;
  if (seen.has(name)) throw new Error(`Alias cycle at ${name}`);
  return resolveColor(tokens, alias[1], seen.add(name));
}

export function renderTokensCss(tokens) {
  const section = (title, entries) =>
    [`  /* ${title} */`, ...entries.map(([name, value]) => `  --${name}: ${value};`)].join('\n');
  const list = (family) => tokens[family].tokens.map((t) => [t.name, cssValue(t.value)]);
  const families = Object.entries(tokens.type.families).map(([key, stack]) => [`font-${key}`, stack]);

  return [
    '/* GENERATED from design/tokens.json by design/build-tokens.mjs. Do not edit; run `npm run tokens`. */',
    ':root {',
    [
      section('Colour', list('color')),
      section('Font families', families),
      section('Spacing', list('spacing')),
      section('Radius', list('radius')),
      section('Shadow', list('shadow')),
    ].join('\n\n'),
    '}',
    '',
  ].join('\n');
}

export function loadTokens() {
  return JSON.parse(readFileSync(SOURCE, 'utf8'));
}

// The backend's emails cannot read CSS variables, so they get the same tokens
// as literal values: every colour with its aliases resolved, plus the shadows.
export const EMAIL_OUTPUT = path.resolve(root, '..', 'backend', 'app', 'templates', 'email', 'tokens.json');

export function renderEmailTokens(tokens) {
  const values = {};
  for (const token of tokens.color.tokens) values[token.name] = resolveColor(tokens, token.name);
  for (const token of tokens.shadow.tokens) values[token.name] = token.value;
  return `${JSON.stringify(
    {
      $comment: 'GENERATED from dashboard/design/tokens.json by dashboard/design/build-tokens.mjs. Do not edit; run `npm run tokens` in dashboard/.',
      tokens: values,
    },
    null,
    2,
  )}\n`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const tokens = loadTokens();
  const outputs = [
    [OUTPUT, renderTokensCss(tokens)],
    [EMAIL_OUTPUT, renderEmailTokens(tokens)],
  ];
  const check = process.argv.includes('--check');
  let stale = false;
  for (const [file, content] of outputs) {
    const name = path.relative(root, file);
    if (!check) {
      writeFileSync(file, content);
      console.log(`Wrote ${name}`);
    } else if (readFileSync(file, 'utf8') !== content) {
      console.error(`${name} is out of date. Run \`npm run tokens\`.`);
      stale = true;
    } else {
      console.log(`${name} is up to date.`);
    }
  }
  if (stale) process.exit(1);
}
