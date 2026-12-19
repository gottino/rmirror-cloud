// Generates app/tokens.css from design/tokens.json (same folder).
//   npm run tokens          write the file
//   npm run tokens -- --check   exit 1 if the committed file is out of date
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

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const css = renderTokensCss(loadTokens());
  if (process.argv.includes('--check')) {
    if (readFileSync(OUTPUT, 'utf8') !== css) {
      console.error('app/tokens.css is out of date. Run `npm run tokens`.');
      process.exit(1);
    }
    console.log('app/tokens.css is up to date.');
  } else {
    writeFileSync(OUTPUT, css);
    console.log(`Wrote ${path.relative(root, OUTPUT)}`);
  }
}
