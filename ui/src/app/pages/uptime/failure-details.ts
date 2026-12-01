import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { KeyValuePipe } from '@angular/common';

import { UptimeFailureDetails, UptimeFailureKind } from '../../core/models';

const KIND_LABELS: Record<UptimeFailureKind, string> = {
  dns: 'DNS resolution failed',
  connection_refused: 'Connection refused',
  tls: 'TLS handshake failed',
  timeout: 'Timed out',
  http_status: 'HTTP error status',
  other: 'Other failure',
};

/** The Failure Kind as a reader-facing headline; an HTTP status names its code. */
export function failureHeadline(details: UptimeFailureDetails): string {
  if (details.failure_kind === 'http_status' && details.status_code !== null) {
    return `HTTP ${details.status_code}`;
  }
  return details.failure_kind ? KIND_LABELS[details.failure_kind] : 'Failed';
}

/**
 * What a failed Uptime Check (or a failed Test connection) recorded about the
 * request: the URLs, the raw error, and for an HTTP error status the kept
 * headers and body excerpt. The excerpt is interpolated as text, so HTML in it
 * is shown, never rendered.
 */
@Component({
  selector: 'app-failure-details',
  imports: [KeyValuePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let d = details();
    <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
      @if (d.requested_url !== null) {
        <dt class="text-muted-foreground">Requested</dt>
        <dd class="break-all font-mono">{{ d.requested_url }}</dd>
        @if (redirected()) {
          <dt class="text-muted-foreground">Ended at</dt>
          <dd class="break-all font-mono">{{ d.final_url }}</dd>
        }
      }
      @if (showError()) {
        <dt class="text-muted-foreground">Error</dt>
        <dd class="break-all font-mono">{{ d.error }}</dd>
      }
    </dl>
    @if (d.requested_url === null && notCapturedHint()) {
      <p class="mt-1 text-xs text-muted-foreground">
        Request details not captured — this Check was recorded before Outpost kept them.
      </p>
    }
    @if (d.response_headers !== null || d.response_excerpt !== null) {
      <details class="mt-2 text-xs">
        <summary class="cursor-pointer text-muted-foreground">Response</summary>
        @if (d.response_headers !== null) {
          <dl class="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 font-mono">
            @for (header of d.response_headers | keyvalue; track header.key) {
              <dt class="text-muted-foreground">{{ header.key }}</dt>
              <dd class="break-all">{{ header.value }}</dd>
            }
          </dl>
        }
        @if (d.response_excerpt !== null) {
          <pre
            class="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-2 font-mono"
            >{{ d.response_excerpt }}</pre>
        }
      </details>
    }
  `,
})
export class FailureDetailsView {
  readonly details = input.required<UptimeFailureDetails>();
  /** Off for an ad-hoc Test connection, which always carries details when it fails. */
  readonly notCapturedHint = input(true);

  readonly redirected = computed(() => {
    const d = this.details();
    return d.final_url !== null && d.final_url !== d.requested_url;
  });

  /** The raw error only adds something when the headline doesn't already say it. */
  readonly showError = computed(() => {
    const d = this.details();
    return d.error !== null && d.error !== failureHeadline(d);
  });
}
