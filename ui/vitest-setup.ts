const HALF_HOUR_OFFSET_ZONE_WITHOUT_DST = 'Asia/Kolkata';
process.env['TZ'] = HALF_HOUR_OFFSET_ZONE_WITHOUT_DST;

import '@testing-library/jest-dom/vitest';
import { server } from './src/mocks/node';
import { beforeAll, afterEach, afterAll, chai } from 'vitest';

chai.config.truncateThreshold = 0;

const doNothingWithoutALayoutEngine = (): void => undefined;
const doNothingForSyntheticPointers = (): void => undefined;
Element.prototype.scrollIntoView ??= doNothingWithoutALayoutEngine;

class ResizeObserverWithoutALayoutEngine {
  observe = doNothingWithoutALayoutEngine;
  unobserve = doNothingWithoutALayoutEngine;
  disconnect = doNothingWithoutALayoutEngine;
}
globalThis.ResizeObserver ??= ResizeObserverWithoutALayoutEngine;

Element.prototype.setPointerCapture = doNothingForSyntheticPointers;

window.matchMedia = (media: string): MediaQueryList =>
  Object.assign(new EventTarget(), {
    media,
    matches: false,
    onchange: null,
    addListener: doNothingWithoutALayoutEngine,
    removeListener: doNothingWithoutALayoutEngine,
  });

if (globalThis.localStorage === undefined) {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: (globalThis as unknown as { jsdom: { window: Window } }).jsdom.window.localStorage,
  });
}

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
