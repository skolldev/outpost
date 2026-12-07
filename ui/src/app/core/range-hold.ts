import { Injectable, computed, signal } from '@angular/core';

interface Hold {
  readonly reason: string;
}

@Injectable({ providedIn: 'root' })
export class RangeHold {
  private readonly current = signal<Hold | null>(null);
  readonly reason = computed(() => this.current()?.reason ?? null);

  hold(reason: string): () => void {
    const hold: Hold = { reason };
    this.current.set(hold);
    return () => {
      if (this.current() === hold) this.current.set(null);
    };
  }
}
