import '@testing-library/jest-dom/vitest';
import { server } from './src/mocks/node';
import { beforeAll, afterEach, afterAll } from 'vitest';

const scrollIntoViewWithoutALayoutEngine = (): void => undefined;
Element.prototype.scrollIntoView ??= scrollIntoViewWithoutALayoutEngine;

if (globalThis.localStorage === undefined) {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: (globalThis as unknown as { jsdom: { window: Window } }).jsdom.window.localStorage,
  });
}

beforeAll(() => server.listen());
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
