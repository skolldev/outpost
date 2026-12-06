import { Injectable, inject } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { RouterStateSnapshot, TitleStrategy } from '@angular/router';

@Injectable({ providedIn: 'root' })
export class PageTitle extends TitleStrategy {
  private readonly title = inject(Title);
  private currentPath: string | null = null;
  private named: { readonly path: string | null; readonly page: string } | null = null;

  override updateTitle(snapshot: RouterStateSnapshot): void {
    this.currentPath = pathOf(snapshot.url);
    if (this.named?.path !== this.currentPath) this.named = null;
    this.show(this.named?.page ?? this.buildTitle(snapshot));
  }

  name(page: string): void {
    this.named = { path: this.currentPath, page };
    this.show(page);
  }

  private show(page: string | undefined): void {
    this.title.setTitle(page ? `${page} · Outpost` : 'Outpost');
  }
}

function pathOf(url: string): string {
  return url.split(/[?#]/)[0];
}
