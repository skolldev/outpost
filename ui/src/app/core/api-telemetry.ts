import { HttpErrorResponse, HttpInterceptorFn, HttpResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { tap } from 'rxjs';

import { LogLevel, SelfMonitoring } from './self-monitoring';

const FIXED_SEGMENT = /^[a-z]+(-[a-z]+)*$/;
const EXPECTED_REFUSALS = [401, 404, 409, 422];

export const apiTelemetryInterceptor: HttpInterceptorFn = (request, next) => {
  if (!request.url.startsWith('/api/')) return next(request);
  const monitoring = inject(SelfMonitoring);
  const startedAt = performance.now();
  const attributes = { method: request.method, endpoint: endpointTemplate(request.url) };
  const elapsed = () => Math.round(performance.now() - startedAt);
  return next(request).pipe(
    tap({
      next: (event) => {
        if (event instanceof HttpResponse) {
          monitoring.log('debug', 'API request answered', {
            ...attributes,
            status: event.status,
            duration_ms: elapsed(),
          });
        }
      },
      error: (error: unknown) => {
        const status = error instanceof HttpErrorResponse ? error.status : 0;
        monitoring.log(failureLevel(status), 'API request failed', {
          ...attributes,
          status,
          duration_ms: elapsed(),
          online: navigator.onLine,
        });
      },
    }),
  );
};

export function endpointTemplate(url: string): string {
  return url
    .split(/[?#]/)[0]
    .split('/')
    .map((segment) => (segment === '' || FIXED_SEGMENT.test(segment) ? segment : ':id'))
    .join('/');
}

function failureLevel(status: number): LogLevel {
  if (EXPECTED_REFUSALS.includes(status)) return 'debug';
  const unreadableAnswer = status >= 200 && status < 300;
  return status >= 500 || unreadableAnswer ? 'error' : 'warn';
}
