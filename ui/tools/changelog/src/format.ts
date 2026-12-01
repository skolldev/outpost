import { format, resolveConfig } from 'prettier';

export async function formatMarkdown(text: string, filePath: string): Promise<string> {
  const config = (await resolveConfig(filePath)) ?? {};
  return format(text, { ...config, filepath: filePath, parser: 'markdown' });
}
