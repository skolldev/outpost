import { describe, expect, it } from 'vitest';
import { onOneLine, parseTelemetry, withoutControls } from './terminal-text.js';

const ESC = '\u001b';

describe('withoutControls', () => {
  it.each([
    ['colour', `${ESC}[31mred${ESC}[0m`, 'red'],
    ['cursor movement and clearing', `a${ESC}[2J${ESC}[1;1Hb`, 'ab'],
    ['a window title', `a${ESC}]0;owned\u0007b`, 'ab'],
    ['a hyperlink', `${ESC}]8;;https://evil.test${ESC}\\here${ESC}]8;;${ESC}\\`, 'here'],
    ['bell, backspace and carriage return', 'a\u0007\b\rb', 'ab'],
    ['single-character C1 introducers', 'a\u009b31mb\u0085c', 'abc'],
    ['bidirectional overrides', 'a\u202egnp.exe\u2066b', 'agnp.exeb'],
  ])('removes %s', (_, hostile, harmless) => {
    expect(withoutControls(hostile)).toBe(harmless);
  });

  it('leaves no introducer behind when sequences are nested', () => {
    const hostile = `${ESC}${ESC}[31m[2J${ESC}]52;c;b3duZWQ=`;

    expect(withoutControls(hostile)).not.toMatch(/\p{Cc}/u);
  });

  it('keeps ordinary text, line breaks and tabs', () => {
    const text = 'Größe 漢字 👩‍💻 [31m]\n\tat main';

    expect(withoutControls(text)).toBe(text);
  });
});

it('puts text on one line', () => {
  expect(onOneLine(' boom\r\n\tat main ')).toBe('boom at main');
});

it('strips every string in an answer, however deep', () => {
  const json = JSON.stringify({ issues: [{ title: `${ESC}[2Jboom`, event_count: 3 }] });

  expect(parseTelemetry(json)).toEqual({ issues: [{ title: 'boom', event_count: 3 }] });
});
