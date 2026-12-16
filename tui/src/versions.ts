const OLDEST_OUTPOST = '0.5.0';
const OLDEST_NODE = '22.19';

export const NEEDS_OUTPOST = `the Outpost TUI needs Outpost ${OLDEST_OUTPOST} or newer`;

export function outpostTooOld(
  installation: string,
  server: string,
  tui: string,
): string | undefined {
  if (!isOlder(server, tui)) {
    return undefined;
  }
  const runs = `${installation} runs Outpost ${server}`;
  return isOlder(server, OLDEST_OUTPOST)
    ? `${runs}, but ${NEEDS_OUTPOST}.`
    : `${runs}, which is too old for this Outpost TUI (${tui}). Install the matching one:\n\n  npm install -g @skolldev/outpost@${minorVersion(server)?.join('.')}`;
}

export function nodeTooOld(node: string): string | undefined {
  return isOlder(node, OLDEST_NODE)
    ? `The Outpost TUI needs Node ${OLDEST_NODE} or newer. This is Node ${node}.`
    : undefined;
}

function isOlder(version: string, than: string): boolean {
  const [major, minor] = minorVersion(version) ?? [Infinity, Infinity];
  const [otherMajor, otherMinor] = minorVersion(than) ?? [0, 0];
  return major < otherMajor || (major === otherMajor && minor < otherMinor);
}

function minorVersion(version: string): readonly [number, number] | undefined {
  const [, major, minor] = /^(\d+)\.(\d+)/.exec(version) ?? [];
  return major && minor ? [Number(major), Number(minor)] : undefined;
}
