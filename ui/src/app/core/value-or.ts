import { Resource, Signal, computed } from '@angular/core';

export function valueOr<T>(resource: Resource<T | undefined>, fallback: T): Signal<T> {
  return computed(() => (resource.hasValue() ? resource.value() : fallback));
}
