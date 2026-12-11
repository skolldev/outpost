export interface Shortcut {
  readonly keys: readonly string[];
  readonly action: string;
}

export interface ShortcutGroup {
  readonly title: string;
  readonly shortcuts: readonly Shortcut[];
}

export function isPageShortcut(event: KeyboardEvent): boolean {
  return (
    !event.defaultPrevented &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !isTyping(event.target)
  );
}

export function matches(shortcut: Shortcut, key: string): boolean {
  return shortcut.keys.includes(key);
}

export function commandFor<C extends string>(
  key: string,
  table: Readonly<Record<C, Shortcut>>,
): C | null {
  const commands = Object.keys(table) as C[];
  return commands.find((command) => matches(table[command], key)) ?? null;
}

export function isLetterKey(key: string): boolean {
  return key.length === 1;
}

export function keyLabel(key: string): string {
  return KEY_LABELS[key] ?? key;
}

export function hint(shortcut: Shortcut): string {
  return `${shortcut.action} (${shortcut.keys.map(keyLabel).join(' or ')})`;
}

export function ariaKeys(shortcut: Shortcut): string {
  return shortcut.keys.join(' ');
}

const KEY_LABELS: Partial<Record<string, string>> = {
  ' ': 'Space',
  ArrowDown: '↓',
  ArrowUp: '↑',
  ArrowLeft: '←',
  ArrowRight: '→',
  Escape: 'Esc',
  J: '⇧ J',
  K: '⇧ K',
};

function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
  );
}
