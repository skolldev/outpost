export interface SourceFile {
  path: string;
  source: string;
}

export const STYLESHEET = 'src/styles.css';

const REFERENCE = /var\(\s*(--[\w-]+)|[\w\]-]\((--[\w-]+)\)/g;
const DEFINITION = [
  /(?<![\w-])(--[\w-]+)\s*:/g,
  /\[style\.(--[\w-]+)\]/g,
  /setProperty\(\s*['"](--[\w-]+)/g,
];
const COLOUR = /^(?:oklch|oklab|lch|lab|rgb|rgba|hsl|hsla|hwb|color-mix|color)\(|^#/;

export function checkTokens(
  files: readonly SourceFile[],
  vendored: readonly SourceFile[] = [],
): string[] {
  const defined = new Set<string>();
  for (const { source } of [...files, ...vendored]) {
    for (const pattern of DEFINITION) {
      for (const match of source.matchAll(pattern)) defined.add(match[1]!);
    }
  }

  const problems: string[] = [];
  for (const { path, source } of files) {
    for (const match of source.matchAll(REFERENCE)) {
      const name = match[1] ?? match[2]!;
      if (defined.has(name)) continue;
      const line = source.slice(0, match.index).split('\n').length;
      problems.push(`${path}:${line}: var(${name}) is not defined in any stylesheet or binding`);
    }
  }

  const stylesheet = files.find((file) => file.path === STYLESHEET);
  if (stylesheet) problems.push(...unpairedThemeTokens(stylesheet.source));
  return problems;
}

function unpairedThemeTokens(css: string): string[] {
  const light = declarations(css, ':root');
  const dark = declarations(css, ':root.dark');
  const problems: string[] = [];
  for (const [name, value] of light) {
    if (COLOUR.test(value) && !dark.has(name)) {
      problems.push(`${STYLESHEET}: ${name} is a colour in :root but missing from :root.dark`);
    }
  }
  for (const name of dark.keys()) {
    if (!light.has(name))
      problems.push(`${STYLESHEET}: ${name} is in :root.dark but missing from :root`);
  }
  return problems;
}

function declarations(css: string, selector: string): Map<string, string> {
  const start = css.search(new RegExp(`^${selector.replace('.', '\\.')}\\s*\\{`, 'm'));
  if (start < 0) return new Map();
  const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('\n}', start));
  return new Map(
    [...body.matchAll(/^\s*(--[\w-]+)\s*:\s*([^;]+);/gm)].map((m) => [m[1]!, m[2]!.trim()]),
  );
}
