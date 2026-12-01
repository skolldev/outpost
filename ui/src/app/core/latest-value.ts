import { Resource, Signal, linkedSignal } from '@angular/core';

export function latestValue<T>(resource: Resource<T>): Signal<T | undefined> {
  return linkedSignal<{ loading: boolean; value: T | undefined }, T | undefined>({
    source: () => ({
      loading: resource.isLoading(),
      value: resource.hasValue() ? resource.value() : undefined,
    }),
    computation: (next, previous) => (next.loading ? (previous?.value ?? next.value) : next.value),
  });
}
