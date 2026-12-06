import { Injectable } from '@angular/core';
import { toast } from '@spartan-ng/brain/sonner';

export interface Outcome {
  readonly message: string;
  readonly consequence: string;
}

@Injectable({ providedIn: 'root' })
export class Feedback {
  success(message: string): void {
    toast.success(message);
  }

  undoable({ message, consequence }: Outcome, undo: () => void): void {
    toast.success(message, {
      description: consequence,
      duration: 10_000,
      action: { label: 'Undo', onClick: () => undo() },
    });
  }

  error(message: string): void {
    toast.error(message, { duration: 10_000 });
  }
}
