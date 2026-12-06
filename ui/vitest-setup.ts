import '@testing-library/jest-dom/vitest';
import { server } from './src/mocks/node';
import { beforeAll, afterEach, afterAll } from 'vitest';

const doNothingWithoutALayoutEngine = (): void => undefined;
Element.prototype.scrollIntoView ??= doNothingWithoutALayoutEngine;

class ResizeObserverWithoutALayoutEngine {
  observe = doNothingWithoutALayoutEngine;
  unobserve = doNothingWithoutALayoutEngine;
  disconnect = doNothingWithoutALayoutEngine;
}
globalThis.ResizeObserver ??= ResizeObserverWithoutALayoutEngine;

window.matchMedia ??= (media: string): MediaQueryList =>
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

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
