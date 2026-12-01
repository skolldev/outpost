const TOOL_DIRECTIVE =
  /^(?:\/\/\/\s*<reference\b|(?:\/\/|\/\*)\s*(?:eslint\b|eslint-disable|eslint-enable|global\s|@ts-(?:check|nocheck|expect-error)\b|prettier-ignore\b)|<!--\s*prettier-ignore\b)/;

export function isToolDirective(commentSource: string): boolean {
  return TOOL_DIRECTIVE.test(commentSource);
}
