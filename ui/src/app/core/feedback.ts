import { Injectable } from '@angular/core';
import { toast } from '@spartan-ng/brain/sonner';

export interface Outcome {
  readonly message: string;
  readonly consequence: string;
}

export interface ToastAction {
  readonly label: string;
  readonly run: () => void;
}

export const UNDO_WINDOW_MS = 10_000;

@Injectable({ providedIn: 'root' })
export class Feedback {
  success(message: string): void {
    toast.success(message);
  }

  undoable({ message, consequence }: Outcome, undo: () => void): string | number {
    return toast.success(message, {
      description: consequence,
      duration: UNDO_WINDOW_MS,
      action: { label: 'Undo', onClick: () => undo() },
    });
  }

  dismiss(id: string | number): void {
    toast.dismiss(id);
  }

  error(message: string, action?: ToastAction): string | number {
    return toast.error(message, {
      duration: 10_000,
      ...(action && { action: { label: action.label, onClick: () => action.run() } }),
    });
  }
}
