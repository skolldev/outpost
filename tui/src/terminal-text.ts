import { stripVTControlCharacters } from 'node:util';

const CONTROLS = /[\p{Cc}\p{Zl}\p{Zp}]/gu;
const REORDERING = /\p{Bidi_Control}/gu;

export function withoutControls(text: string): string {
  return stripVTControlCharacters(text)
    .replace(REORDERING, '')
    .replace(CONTROLS, (control) => (control === '\n' || control === '\t' ? control : ''));
}

export function onOneLine(text: string): string {
  return withoutControls(text).replace(/\s+/g, ' ').trim();
}

export function parseTelemetry(json: string): unknown {
  return JSON.parse(json, (_, value: unknown) =>
    typeof value === 'string' ? withoutControls(value) : value,
  );
}
