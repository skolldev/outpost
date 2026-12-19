import { TestBed } from '@angular/core/testing';

import { Clipboard } from './clipboard';
import { SelfMonitoring } from './self-monitoring';

const log = vi.fn();
const realClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

function offer(clipboard: unknown): Clipboard {
  Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });
  TestBed.configureTestingModule({ providers: [{ provide: SelfMonitoring, useValue: { log } }] });
  return TestBed.inject(Clipboard);
}

beforeEach(() => log.mockReset());

afterEach(() => {
  if (realClipboard) Object.defineProperty(navigator, 'clipboard', realClipboard);
  else Reflect.deleteProperty(navigator, 'clipboard');
});

describe('Clipboard', () => {
  it('copies and logs what kind of thing it was, never the text', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);

    expect(await offer({ writeText }).copy('s3cret', 'api token setup')).toBe(true);

    expect(writeText).toHaveBeenCalledWith('s3cret');
    expect(log).toHaveBeenCalledWith('debug', 'Copied to clipboard', { what: 'api token setup' });
  });

  it.each([
    ['unavailable', undefined],
    ['denied', { writeText: () => Promise.reject(new Error('s3cret')) }],
  ])('reports a clipboard that is %s', async (reason, clipboard) => {
    expect(await offer(clipboard).copy('s3cret', 'trace id')).toBe(false);

    expect(log).toHaveBeenCalledWith(
      'info',
      'Clipboard copy failed',
      expect.objectContaining({ what: 'trace id', reason }),
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain('s3cret');
  });
});
