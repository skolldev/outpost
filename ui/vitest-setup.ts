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

if (globalThis.localStorage === undefined) {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: (globalThis as unknown as { jsdom: { window: Window } }).jsdom.window.localStorage,
  });
}

beforeAll(() => server.listen());
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
