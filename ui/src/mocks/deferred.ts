export interface Deferred {
  readonly promise: Promise<void>;
  readonly resolve: () => void;
}

export function deferred(): Deferred {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
}

export interface Held {
  readonly requested: Promise<void>;
  readonly answered: Promise<void>;
  release(): void;
  answer<T>(respond: () => T | Promise<T>): Promise<T>;
}

export function held(): Held {
  const requested = deferred();
  const gate = deferred();
  const answered = deferred();
  return {
    requested: requested.promise,
    answered: answered.promise,
    release: gate.resolve,
    async answer(respond) {
      requested.resolve();
      await gate.promise;
      try {
        return await respond();
      } finally {
        setTimeout(() => setTimeout(answered.resolve));
      }
    },
  };
}
