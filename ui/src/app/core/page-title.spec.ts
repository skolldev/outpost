import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, TitleStrategy, provideRouter } from '@angular/router';

import { appConfig } from '../app.config';
import { PageTitle } from './page-title';

@Component({ template: '' })
class Blank {}

describe('PageTitle', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'named', title: 'Logs', component: Blank },
          { path: 'unnamed', component: Blank },
        ]),
        { provide: TitleStrategy, useExisting: PageTitle },
      ],
    });
  });

  it('names the tab after the page, then Outpost', async () => {
    await TestBed.inject(Router).navigateByUrl('/named');

    expect(document.title).toBe('Logs · Outpost');
  });

  it('names the tab Outpost on a page without a title', async () => {
    await TestBed.inject(Router).navigateByUrl('/named');
    await TestBed.inject(Router).navigateByUrl('/unnamed');

    expect(document.title).toBe('Outpost');
  });
});

describe('PageTitle naming a page', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'issues/:id', title: 'Issue', component: Blank },
          { path: 'logs', title: 'Logs', component: Blank },
        ]),
        { provide: TitleStrategy, useExisting: PageTitle },
      ],
    });
  });

  it('keeps the name while only the query changes', async () => {
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/issues/1');
    TestBed.inject(PageTitle).name('TypeError: boom');

    await router.navigateByUrl('/issues/1?event=e2');

    expect(document.title).toBe('TypeError: boom · Outpost');
  });

  it('drops the name once the path changes', async () => {
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/issues/1');
    TestBed.inject(PageTitle).name('TypeError: boom');

    await router.navigateByUrl('/issues/2');
    expect(document.title).toBe('Issue · Outpost');
    await router.navigateByUrl('/logs');

    expect(document.title).toBe('Logs · Outpost');
  });
});

describe('the app’s title strategy', () => {
  it('is PageTitle', () => {
    const provider = appConfig.providers.find(
      (p) => typeof p === 'object' && p !== null && 'provide' in p && p.provide === TitleStrategy,
    );

    expect(provider).toEqual({ provide: TitleStrategy, useExisting: PageTitle });
  });
});
