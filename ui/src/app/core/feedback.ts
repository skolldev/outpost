import { Injectable } from '@angular/core';
import { toast } from '@spartan-ng/brain/sonner';

@Injectable({ providedIn: 'root' })
export class Feedback {
  success(message: string): void {
    toast.success(message);
  }

  error(message: string): void {
    toast.error(message, { duration: 10_000 });
  }
}
