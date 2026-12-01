import { Resource, Signal, linkedSignal } from '@angular/core';

/**
 * The last value `resource` loaded, held while a changed request is loading.
 *
 * A new request puts an `httpResource` back to `loading` with no value (only
 * `reload()` keeps the old one), so a page reading `value()` empties its table or
 * unmounts its chart on every filter change and redraws a moment later. Read it
 * through this instead. An error or an idle request (`undefined`) still clears it.
 *
 * Call it in an injection context.
 */
export function latestValue<T>(resource: Resource<T>): Signal<T | undefined> {
  return linkedSignal<{ loading: boolean; value: T | undefined }, T | undefined>({
    source: () => ({
      loading: resource.isLoading(),
      value: resource.hasValue() ? resource.value() : undefined,
    }),
    computation: (next, previous) => (next.loading ? (previous?.value ?? next.value) : next.value),
  });
}
