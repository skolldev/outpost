import { inject, Injectable } from '@angular/core';

import { SelfMonitoring } from './self-monitoring';

export type Copied =
  | 'api token setup'
  | 'event id'
  | 'invitation or reset link'
  | 'log record'
  | 'project setup'
  | 'trace id';

@Injectable({ providedIn: 'root' })
export class Clipboard {
  private readonly monitoring = inject(SelfMonitoring);

  async copy(text: string, what: Copied): Promise<boolean> {
    const available = navigator.clipboard !== undefined;
    try {
      if (!available) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(text);
      this.monitoring.log('debug', 'Copied to clipboard', { what });
      return true;
    } catch {
      this.monitoring.log('info', 'Clipboard copy failed', {
        what,
        reason: available ? 'denied' : 'unavailable',
        secure_context: window.isSecureContext,
      });
      return false;
    }
  }
}
