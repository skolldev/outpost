"""The source code the demo's stack traces point into.

Storefront frames resolve through real source maps built from these TypeScript files
(see sourcemaps.py), so Outpost's symbolicator attaches this text as frame context.
Python frames carry the same context inline, as sentry-python does. Line numbers are
never hard-coded: a frame names the snippet it stopped on and we search for it.
"""

TYPESCRIPT = {
    "src/app/features/catalog/product-detail/product-detail.component.ts": """\
import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { CartStore } from '../../cart/cart.store';
import { Product, Variant } from '../catalog.models';
import { ProductStore } from '../product.store';

@Component({
  selector: 'lsp-product-detail',
  templateUrl: './product-detail.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProductDetailComponent {
  private readonly products = inject(ProductStore);
  private readonly cart = inject(CartStore);

  readonly slug = input.required<string>();
  readonly product = this.products.bySlug(this.slug);

  /** The size the customer picked, falling back to the first in stock. */
  readonly selectedVariant = computed<Variant>(() => {
    const product: Product = this.product();
    const chosen = this.products.selectedVariantId();
    return product.variants.find((v) => v.id === chosen) ?? product.variants[0];
  });

  readonly price = computed(() => this.selectedVariant().price);

  addToCart(quantity: number): void {
    const variant = this.selectedVariant();
    this.cart.add({ sku: variant.sku, quantity });
  }
}
""",
    "src/app/features/checkout/checkout.service.ts": """\
import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { CheckoutRequest, OrderConfirmation } from './checkout.models';

const SUBMIT_TIMEOUT_MS = 20_000;

@Injectable({ providedIn: 'root' })
export class CheckoutService {
  private readonly http = inject(HttpClient);

  submit(request: CheckoutRequest): Observable<OrderConfirmation> {
    return this.http
      .post<OrderConfirmation>(`${environment.apiBase}/api/v2/checkout/submit`, request)
      .pipe(timeout(SUBMIT_TIMEOUT_MS));
  }
}
""",
    "src/app/features/checkout/payment-step/payment-step.component.ts": """\
import { Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import * as Sentry from '@sentry/angular';
import { CartStore } from '../../cart/cart.store';
import { CheckoutService } from '../checkout.service';

@Component({
  selector: 'lsp-payment-step',
  templateUrl: './payment-step.component.html',
})
export class PaymentStepComponent {
  private readonly checkout = inject(CheckoutService);
  private readonly cart = inject(CartStore);
  private readonly router = inject(Router);

  readonly submitting = signal(false);
  readonly failure = signal<string | null>(null);

  placeOrder(): void {
    this.submitting.set(true);
    this.checkout.submit(this.cart.toCheckoutRequest()).subscribe({
      next: (order) => this.router.navigate(['/checkout/confirmation', order.id]),
      error: (error: unknown) => {
        this.submitting.set(false);
        this.failure.set('Your payment could not be processed.');
        Sentry.captureException(error);
      },
    });
  }
}
""",
    "src/app/features/cart/cart.store.ts": """\
import { Injectable, computed, inject, signal } from '@angular/core';
import { CartApi } from './cart.api';
import { LocalCartStorage } from '../../core/storage/local-cart.storage';
import { CartLine } from './cart.models';

@Injectable({ providedIn: 'root' })
export class CartStore {
  private readonly api = inject(CartApi);
  private readonly storage = inject(LocalCartStorage);

  readonly lines = signal<CartLine[]>(this.storage.load());
  readonly itemCount = computed(() => this.lines().reduce((sum, line) => sum + line.quantity, 0));

  add(line: CartLine): void {
    this.lines.update((lines) => [...lines, line]);
    this.storage.save(this.lines());
    this.api.addItem(line).subscribe();
  }
}
""",
    "src/app/core/storage/local-cart.storage.ts": """\
import { Injectable } from '@angular/core';
import { CartLine } from '../../features/cart/cart.models';

const KEY = 'lsp.cart.v3';

@Injectable({ providedIn: 'root' })
export class LocalCartStorage {
  load(): CartLine[] {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]');
  }

  save(lines: CartLine[]): void {
    localStorage.setItem(KEY, JSON.stringify(lines));
  }
}
""",
    "src/app/core/http/api-error.interceptor.ts": """\
import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, throwError } from 'rxjs';
import { ToastService } from '../toast/toast.service';

export const apiErrorInterceptor: HttpInterceptorFn = (request, next) => {
  const toasts = inject(ToastService);
  return next(request).pipe(
    catchError((error: HttpErrorResponse) => {
      if (error.status >= 500) {
        toasts.error('Something went wrong on our side. Please try again.');
      }
      return throwError(() => error);
    }),
  );
};
""",
    "src/app/shared/pipes/delivery-estimate.pipe.ts": """\
import { Pipe, PipeTransform, inject, LOCALE_ID } from '@angular/core';

/** Renders carrier ETAs such as "2026-11-07 14:00:00" for the current locale. */
@Pipe({ name: 'deliveryEstimate', pure: true })
export class DeliveryEstimatePipe implements PipeTransform {
  private readonly locale = inject(LOCALE_ID);

  transform(eta: string | null): string {
    if (!eta) {
      return '';
    }
    const date = new Date(eta);
    return new Intl.DateTimeFormat(this.locale, { weekday: 'long', day: 'numeric', month: 'long' }).format(date);
  }
}
""",
    "src/app/features/search/search-box.component.ts": """\
import { Component, inject, output, signal } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { debounceTime, distinctUntilChanged, switchMap } from 'rxjs';
import { SearchApi } from './search.api';

@Component({
  selector: 'lsp-search-box',
  templateUrl: './search-box.component.html',
})
export class SearchBoxComponent {
  private readonly api = inject(SearchApi);

  readonly term = signal('');
  readonly results = output<string[]>();

  constructor() {
    toObservable(this.term)
      .pipe(debounceTime(180), distinctUntilChanged(), switchMap((term) => this.api.suggest(term)))
      .subscribe((hits) => this.results.emit(hits.map((hit) => hit.highlight.title)));
  }
}
""",
    "src/app/core/analytics/consent-banner.component.ts": """\
import { Component, inject, signal } from '@angular/core';
import { AnalyticsService } from './analytics.service';

@Component({
  selector: 'lsp-consent-banner',
  templateUrl: './consent-banner.component.html',
})
export class ConsentBannerComponent {
  private readonly analytics = inject(AnalyticsService);

  readonly visible = signal(true);

  accept(): void {
    this.analytics.enable(structuredClone(this.analytics.defaults));
    this.visible.set(false);
  }
}
""",
    "src/app/app.routes.ts": """\
import { Routes } from '@angular/router';

export const routes: Routes = [
  {
    path: '',
    loadComponent: () => import('./features/home/home.component').then((m) => m.HomeComponent),
  },
  {
    path: 'products/:slug',
    loadComponent: () =>
      import('./features/catalog/product-detail/product-detail.component').then((m) => m.ProductDetailComponent),
  },
  {
    path: 'checkout',
    loadChildren: () => import('./features/checkout/checkout.routes').then((m) => m.CHECKOUT_ROUTES),
  },
];
""",
    "src/app/layout/header/mini-cart.component.ts": """\
import { AfterViewInit, Component, inject, signal } from '@angular/core';
import { CartStore } from '../../features/cart/cart.store';

@Component({
  selector: 'lsp-mini-cart',
  template: `<span class="badge">{{ badge() }}</span>`,
})
export class MiniCartComponent implements AfterViewInit {
  private readonly cart = inject(CartStore);

  readonly badge = signal(0);

  ngAfterViewInit(): void {
    this.badge.set(this.cart.itemCount());
  }
}
""",
}

PYTHON = {
    "fulfillment/tasks/labels.py": """\
\"\"\"Buys a shipping label from the carrier and stores the PDF for the warehouse.\"\"\"
import logging

import boto3
import requests
from celery import shared_task
from django.conf import settings

from fulfillment.carriers import carrier_client
from fulfillment.models import Shipment

logger = logging.getLogger(__name__)
s3 = boto3.client("s3")


@shared_task(bind=True, acks_late=True, max_retries=5, soft_time_limit=60)
def generate_shipping_label(self, shipment_id):
    shipment = Shipment.objects.select_related("order").get(pk=shipment_id)
    client = carrier_client(shipment.carrier)
    try:
        response = client.post(
            "/v2/labels",
            json=shipment.to_carrier_payload(),
            timeout=settings.CARRIER_TIMEOUT_SECONDS,
        )
        response.raise_for_status()
    except requests.Timeout as exc:
        raise self.retry(exc=exc, countdown=2**self.request.retries * 30)

    label = response.json()
    shipment.tracking_number = label["tracking_number"]
    shipment.save(update_fields=["tracking_number"])
    s3.put_object(Bucket=settings.LABEL_BUCKET, Key=f"labels/{shipment.pk}.pdf", Body=label["pdf"])
""",
    "fulfillment/tasks/allocation.py": """\
\"\"\"Reserves physical stock in a warehouse for a confirmed order.\"\"\"
import logging

from celery import shared_task
from django.db import transaction

from fulfillment.models import Order, StockLevel

logger = logging.getLogger(__name__)


@shared_task(acks_late=True, autoretry_for=(ConnectionError,), max_retries=3)
def allocate_order(order_id):
    order = Order.objects.prefetch_related("lines").get(pk=order_id)
    with transaction.atomic():
        for line in order.lines.all():
            level = StockLevel.objects.select_for_update().get(sku=line.sku, warehouse=order.warehouse)
            level.reserved += line.quantity
            level.save(update_fields=["reserved"])
    logger.info("allocated order %s", order.reference)
""",
    "fulfillment/tasks/tracking.py": """\
\"\"\"Polls carriers for status changes and tells the customer when a parcel moves.\"\"\"
import logging

from celery import shared_task

from fulfillment.carriers import carrier_client
from fulfillment.models import Shipment

logger = logging.getLogger(__name__)


@shared_task(soft_time_limit=240)
def sync_tracking_updates(carrier):
    client = carrier_client(carrier)
    pending = Shipment.objects.filter(carrier=carrier, delivered_at__isnull=True)
    for chunk in pending.iterator(chunk_size=200):
        updates = client.get("/v2/tracking", params={"numbers": chunk.tracking_number}).json()
        for update in updates["events"]:
            apply_update(chunk, update)


def apply_update(shipment, update):
    shipment.status = update["status"]
    shipment.eta = update["estimated_delivery"]["date"]
    shipment.save(update_fields=["status", "eta"])
""",
    "fulfillment/tasks/stock.py": """\
\"\"\"Nightly reconciliation against the warehouse management system's CSV export.\"\"\"
import csv
import logging

from celery import shared_task

from fulfillment.models import StockLevel
from fulfillment.wms import open_export

logger = logging.getLogger(__name__)


@shared_task(soft_time_limit=1800)
def reconcile_stock(warehouse):
    with open_export(warehouse) as export:
        for row in csv.DictReader(export, delimiter=";"):
            apply_row(warehouse, row)


def apply_row(warehouse, row):
    on_hand = int(row["qty_on_hand"])
    StockLevel.objects.filter(sku=row["sku"], warehouse=warehouse).update(on_hand=on_hand)
""",
}


def locate(text, snippet):
    """1-based line and 0-based column of the snippet's first occurrence."""
    index = text.index(snippet)
    return text.count("\n", 0, index) + 1, index - (text.rfind("\n", 0, index) + 1)


def python_context(path, snippet, around=5):
    text = PYTHON[path]
    lineno, _ = locate(text, snippet)
    lines = text.split("\n")
    return {
        "lineno": lineno,
        "context_line": lines[lineno - 1],
        "pre_context": lines[max(0, lineno - 1 - around):lineno - 1],
        "post_context": lines[lineno:lineno + around],
    }
