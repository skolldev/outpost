import { HttpErrorResponse } from '@angular/common/http';
import { EnvironmentInjector } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import {
  breadcrumbsIntegration,
  browserTracingIntegration,
  captureException,
  getActiveSpan,
  getCurrentScope,
  getRootSpan,
  init,
  logger,
  makeFetchTransport,
  TraceService,
} from '@sentry/angular';
import { first } from 'rxjs';

import { routeTemplate } from './app-telemetry';
import { UiMonitoring } from './models';
import { Reporter } from './self-monitoring';
import { scrubUrls } from './telemetry-scrubbing';

const COLLECTS_CONSOLE_OUTPUT = 'Console';
const CHUNK_LOAD_FAILURE = /dynamically imported module|Importing a module script failed/i;

export function startSentry(
  config: UiMonitoring,
  injector: EnvironmentInjector,
  send: typeof fetch = fetch.bind(window),
): Reporter {
  init({
    dsn: config.dsn,
    environment: config.environment,
    release: config.release,
    tracesSampleRate: config.traces_sample_rate,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      stackFrameVariables: false,
    },
    integrations: (defaults) => [
      ...defaults.filter(({ name }) => name !== COLLECTS_CONSOLE_OUTPUT),
      breadcrumbsIntegration({ dom: false }),
      browserTracingIntegration({ enableInp: false }),
    ],
    beforeSend: (event, hint) => {
      if (hint.originalException instanceof HttpErrorResponse) return null;
      if (isChunkLoadFailure(hint.originalException)) event.fingerprint = ['chunk-load-failed'];
      return event;
    },
    transport: (options) =>
      makeFetchTransport(options, (url, request) =>
        send(url, { ...request, body: scrubBody(request?.body) }),
      ),
  });
  injector.get(TraceService);
  namePageloadOnceItsRouteIsActive(injector.get(Router));
  return {
    capture: (error) => void captureException(error),
    log: (level, message, attributes) => logger[level](message, attributes),
  };
}

function namePageloadOnceItsRouteIsActive(router: Router): void {
  if (router.navigated) {
    namePageloadAfter(routeTemplate(router.routerState.snapshot.root));
    return;
  }
  router.events
    .pipe(first((event) => event instanceof NavigationEnd))
    .subscribe(() => namePageloadAfter(routeTemplate(router.routerState.snapshot.root)));
}

function namePageloadAfter(name: string): void {
  getCurrentScope().setTransactionName(name);
  const active = getActiveSpan();
  if (active) getRootSpan(active).updateName(name);
}

function scrubBody(body: BodyInit | null | undefined): string {
  if (typeof body !== 'string') throw new Error('Cannot scrub a binary envelope');
  return scrubUrls(body);
}

function isChunkLoadFailure(error: unknown): boolean {
  return error instanceof Error && CHUNK_LOAD_FAILURE.test(error.message);
}
