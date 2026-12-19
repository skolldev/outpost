import {
  EnvironmentInjector,
  ErrorHandler,
  inject,
  Injectable,
  InjectionToken,
} from '@angular/core';

import { UiMonitoring } from './models';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogAttributes = Readonly<Record<string, string | number | boolean>>;

export interface Reporter {
  capture(error: unknown): void;
  log(level: LogLevel, message: string, attributes: LogAttributes): void;
}

const UI_MONITORING_URL = '/api/internal/self-monitoring';

export const SENTRY_SDK = new InjectionToken('SENTRY_SDK', {
  providedIn: 'root',
  factory: () => () => import('./sentry-sdk'),
});

@Injectable({ providedIn: 'root' })
export class SelfMonitoring {
  private readonly injector = inject(EnvironmentInjector);
  private readonly loadSdk = inject(SENTRY_SDK);
  private started: Promise<Reporter | null> = Promise.resolve(null);

  start(): Promise<Reporter | null> {
    this.started = this.load().catch(() => null);
    return this.started;
  }

  capture(error: unknown): void {
    void this.started.then((reporter) => reporter?.capture(error));
  }

  log(level: LogLevel, message: string, attributes: LogAttributes = {}): void {
    void this.started.then((reporter) => reporter?.log(level, message, attributes));
  }

  private async load(): Promise<Reporter | null> {
    const response = await fetch(UI_MONITORING_URL);
    if (response.status !== 200) return null;
    const config = (await response.json()) as UiMonitoring;
    const { startSentry } = await this.loadSdk();
    return startSentry(config, this.injector);
  }
}

@Injectable()
export class MonitoredErrorHandler extends ErrorHandler {
  private readonly monitoring = inject(SelfMonitoring);

  override handleError(error: unknown): void {
    super.handleError(error);
    this.monitoring.capture(error);
  }
}
