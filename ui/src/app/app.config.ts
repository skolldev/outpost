import {
  ApplicationConfig,
  ErrorHandler,
  inject,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import {
  HttpErrorResponse,
  HttpInterceptorFn,
  provideHttpClient,
  withInterceptors,
} from '@angular/common/http';
import { Router, TitleStrategy } from '@angular/router';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { catchError, throwError } from 'rxjs';

import { routes } from './app.routes';
import { apiTelemetryInterceptor } from './core/api-telemetry';
import { AppTelemetry } from './core/app-telemetry';
import { PageTitle } from './core/page-title';
import { MonitoredErrorHandler, SelfMonitoring } from './core/self-monitoring';
import { Theme } from './core/theme';
import { provideSpartanHlm } from '@spartan-ng/helm/utils';

const unauthorizedInterceptor: HttpInterceptorFn = (req, next) => {
  const router = inject(Router);
  const monitoring = inject(SelfMonitoring);
  return next(req).pipe(
    catchError((error: unknown) => {
      if (
        error instanceof HttpErrorResponse &&
        error.status === 401 &&
        !req.url.includes('/auth/')
      ) {
        if (!router.url.startsWith('/login')) {
          monitoring.log('info', 'Session ended, opening sign-in');
        }
        void router.navigate(['/login'], { queryParams: { returnUrl: router.url } });
      }
      return throwError(() => error);
    }),
  );
};

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    { provide: ErrorHandler, useClass: MonitoredErrorHandler },
    provideRouter(routes, withComponentInputBinding()),
    provideHttpClient(withInterceptors([unauthorizedInterceptor, apiTelemetryInterceptor])),
    provideSpartanHlm(),
    { provide: TitleStrategy, useExisting: PageTitle },
    provideAppInitializer(() => {
      inject(Theme);
      void inject(SelfMonitoring).start();
      inject(AppTelemetry).start();
    }),
  ],
};
