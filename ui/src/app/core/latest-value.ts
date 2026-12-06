import { Resource, Signal, linkedSignal } from '@angular/core';

export function latestValue<T>(
  resource: Resource<T>,
  subject: () => unknown = () => null,
): Signal<T | undefined> {
  return linkedSignal<{ subject: unknown; loading: boolean; value: T | undefined }, T | undefined>({
    source: () => ({
      subject: subject(),
      loading: resource.isLoading(),
      value: resource.hasValue() ? resource.value() : undefined,
    }),
    computation: (next, previous) =>
      next.loading && previous !== undefined && previous.source.subject === next.subject
        ? (previous.value ?? next.value)
        : next.value,
  });
}
