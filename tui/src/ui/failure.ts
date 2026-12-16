import { messageOf } from '../message-of.js';
import { TokenRefused } from '../tui-api.js';

export function reportFailure(
  error: unknown,
  onTokenRefused: (reason: string) => void,
  onProblem: (problem: string) => void,
): void {
  const report = error instanceof TokenRefused ? onTokenRefused : onProblem;
  report(messageOf(error));
}
