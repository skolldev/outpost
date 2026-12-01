import '@testing-library/jest-dom/vitest';
import { server } from './src/mocks/node';
import { beforeAll, afterEach, afterAll } from 'vitest';

// jsdom has no layout engine, so scrollIntoView is undefined. spartan's
// hlm-select scrolls the active option into view when its listbox opens; stub
// it to a no-op so those interactions don't crash under the test runner.
if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

// Node 25+ defines its own localStorage global, undefined without --localstorage-file, and it
// shadows jsdom's. Fall back to jsdom's so specs get a working Storage on any Node version.
if (globalThis.localStorage === undefined) {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: (globalThis as unknown as { jsdom: { window: Window } }).jsdom.window.localStorage,
  });
}

beforeAll(() => server.listen());
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
