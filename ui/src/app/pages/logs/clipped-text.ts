import { DestroyRef, Directive, afterNextRender, inject, input, signal } from '@angular/core';

@Directive({ selector: '[appClippedText]', exportAs: 'clippedText' })
export class ClippedText {
  readonly element = input.required<HTMLElement>({ alias: 'appClippedText' });

  readonly clipped = signal(false);

  constructor() {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const element = this.element();
      const measure = () => this.clipped.set(element.scrollWidth > element.clientWidth);
      measure();
      if (typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(measure);
      observer.observe(element);
      destroyRef.onDestroy(() => observer.disconnect());
    });
  }
}

export function hasLineBreak(text: string): boolean {
  return text.trim().includes('\n');
}
