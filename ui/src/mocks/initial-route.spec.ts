import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { render, screen } from '@testing-library/angular';
import { describe, expect, it } from 'vitest';

import { startAt } from './initial-route';

@Component({
  template: `<output>{{ release }}</output>`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class ReleaseAtConstruction {
  readonly release = inject(ActivatedRoute).snapshot.queryParamMap.get('release');
}

const AWKWARD = 'shop@2.0.0&beta=1#rc+2 %40';

describe('startAt', () => {
  it('hands the page the exact query values when it is constructed', async () => {
    await render(ReleaseAtConstruction, {
      providers: [provideRouter([])],
      ...startAt({ release: AWKWARD }, [{ path: '', children: [] }]),
    });

    expect(screen.getByRole('status').textContent).toBe(AWKWARD);
  });

  it('is still needed: delete it once testing-library decodes initialRoute query values', async () => {
    await render(ReleaseAtConstruction, {
      providers: [provideRouter([])],
      routes: [{ path: '', children: [] }],
      initialRoute: `/?release=${encodeURIComponent(AWKWARD)}`,
    });

    expect(screen.getByRole('status').textContent).toBe(encodeURIComponent(AWKWARD));
  });
});
