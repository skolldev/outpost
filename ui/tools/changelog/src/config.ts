export const CHANGE_TYPES = [
  'added',
  'changed',
  'deprecated',
  'removed',
  'fixed',
  'security',
] as const;
export type ChangeType = (typeof CHANGE_TYPES)[number];

export const CHANGE_TYPE_LABELS: Record<ChangeType, string> = {
  added: 'Added',
  changed: 'Changed',
  deprecated: 'Deprecated',
  removed: 'Removed',
  fixed: 'Fixed',
  security: 'Security',
};

export const ENTRY_DIR = '.changelog';
export const ENTRY_DIR_README = 'README.md';
export const CHANGELOG_PATH = 'ui/public/CHANGELOG.md';

export const isChangeType = (value: string): value is ChangeType =>
  (CHANGE_TYPES as readonly string[]).includes(value);
