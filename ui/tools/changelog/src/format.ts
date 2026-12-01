import { format, resolveConfig } from 'prettier';

/** Formats with the repo's Prettier config so `prettier:check` stays green on generated files. */
export async function formatMarkdown(text: string, filePath: string): Promise<string> {
  const config = (await resolveConfig(filePath)) ?? {};
  return format(text, { ...config, filepath: filePath, parser: 'markdown' });
}
