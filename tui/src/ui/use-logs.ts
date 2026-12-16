import { useEffect, useEffectEvent, useReducer, useState } from 'react';
import type { Filter } from '../filter.js';
import { followLogs } from '../follow-logs.js';
import { shiftedLevel, type LowestLevel } from '../log-level.js';
import { messageOf } from '../message-of.js';
import { TokenRefused, type TuiApi } from '../tui-api.js';
import { logRecords, NO_RECORDS } from './log-records.js';

const FIRST_LEVEL: LowestLevel = 'warn';

interface LogsOptions {
  readonly api: TuiApi;
  readonly filter: Filter | undefined;
  readonly everyMs: number;
  readonly onTokenRefused: (reason: string) => void;
}

export type Logs = ReturnType<typeof useLogs>;

export function useLogs({ api, filter, everyMs, onTokenRefused }: LogsOptions) {
  const [view, dispatch] = useReducer(logRecords, NO_RECORDS);
  const [lowestLevel, setLowestLevel] = useState(FIRST_LEVEL);
  const [text, setText] = useState('');
  const [connected, setConnected] = useState(false);
  const [problem, setProblem] = useState<string>();

  const onFailed = useEffectEvent((error: unknown) => {
    if (error instanceof TokenRefused) {
      onTokenRefused(error.message);
    } else {
      setProblem(messageOf(error));
    }
  });

  useEffect(() => {
    if (!filter) {
      return;
    }
    const left = new AbortController();
    void followLogs({
      api,
      query: { filter, lowestLevel, text },
      everyMs,
      onConnected: (recent) => {
        dispatch({ type: 'connected', ...recent });
        setConnected(true);
        setProblem(undefined);
      },
      onArrived: (records) => dispatch({ type: 'arrived', records }),
      onFailed: (error) => onFailed(error),
      signal: left.signal,
    });
    return () => {
      left.abort();
      dispatch({ type: 'cleared' });
      setConnected(false);
      setProblem(undefined);
    };
  }, [api, filter, lowestLevel, text, everyMs]);

  return {
    view,
    dispatch,
    lowestLevel,
    shiftLevel: (by: number) => setLowestLevel((current) => shiftedLevel(current, by)),
    text,
    setText,
    connected,
    problem,
  };
}
