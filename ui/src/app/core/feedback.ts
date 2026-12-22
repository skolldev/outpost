import { Injectable } from '@angular/core';
import { toast } from '@spartan-ng/brain/sonner';

export interface Outcome {
  readonly message: string;
  readonly consequence: string;
}

export const UNDO_WINDOW_MS = 10_000;
const ERROR_MS = 10_000;

@Injectable({ providedIn: 'root' })
export class Feedback {
  success(message: string): void {
    toast.success(message);
  }

  undoable({ message, consequence }: Outcome, undo: () => void): string | number {
    return toast.success(message, {
      description: consequence,
      duration: UNDO_WINDOW_MS,
      action: undoButton(undo),
    });
  }

  dismiss(id: string | number): void {
    toast.dismiss(id);
  }

  error(message: string, undo?: () => void): string | number {
    return toast.error(
      message,
      undo ? { duration: UNDO_WINDOW_MS, action: undoButton(undo) } : { duration: ERROR_MS },
    );
  }
}

function undoButton(undo: () => void) {
  return { label: 'Undo', onClick: () => undo() };
}
