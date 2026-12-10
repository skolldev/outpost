export class RowLinks {
  constructor(
    private readonly host: HTMLElement,
    private readonly selector: string,
  ) {}

  openFromRow(event: MouseEvent): void {
    const target = event.target as Element;
    if (target.closest('a, button')) return;
    if (window.getSelection()?.toString()) return;
    (event.currentTarget as Element).querySelector<HTMLAnchorElement>(this.selector)?.click();
  }

  hasFocus(): boolean {
    return this.focused() >= 0;
  }

  step(step: 1 | -1): void {
    const links = this.links();
    if (links.length === 0) return;
    const current = this.focused();
    const next =
      current < 0
        ? step > 0
          ? 0
          : links.length - 1
        : Math.min(Math.max(current + step, 0), links.length - 1);
    links[next].focus();
  }

  private links(): HTMLAnchorElement[] {
    return [...this.host.querySelectorAll<HTMLAnchorElement>(this.selector)];
  }

  private focused(): number {
    return this.links().indexOf(document.activeElement as HTMLAnchorElement);
  }
}
