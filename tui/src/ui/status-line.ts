import { useRef, useState } from 'react';

const FAILURES_SHOWN = 2;

export interface StatusLine {
  readonly said: string | undefined;
  readonly failures: readonly string[];
  readonly say: (text: string) => () => boolean;
  readonly fail: (issueId: number, reason: string) => void;
  readonly forgetFailure: (issueId: number) => void;
  readonly forgetFailures: () => void;
}

export function useStatusLine(): StatusLine {
  const [said, setSaid] = useState<string>();
  const [failures, setFailures] = useState<ReadonlyMap<number, string>>(new Map());
  const spoken = useRef(0);

  const without = (current: ReadonlyMap<number, string>, issueId: number) =>
    new Map([...current].filter(([id]) => id !== issueId));

  return {
    said,
    failures: [...failures.values()].slice(-FAILURES_SHOWN),
    say: (text) => {
      spoken.current += 1;
      const turn = spoken.current;
      setSaid(text);
      return () => spoken.current === turn;
    },
    fail: (issueId, reason) =>
      setFailures((current) => without(current, issueId).set(issueId, reason)),
    forgetFailure: (issueId) => setFailures((current) => without(current, issueId)),
    forgetFailures: () => setFailures(new Map()),
  };
}
