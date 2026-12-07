import { Injectable, signal } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class RangeHold {
  private readonly heldBy = signal<string | null>(null);
  readonly reason = this.heldBy.asReadonly();

  hold(reason: string): () => void {
    this.heldBy.set(reason);
    return () => {
      if (this.heldBy() === reason) this.heldBy.set(null);
    };
  }
}
