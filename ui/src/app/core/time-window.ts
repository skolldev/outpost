import { ParamCodec } from './url-state';

export interface TimeWindow {
  from: string;
  to: string | null;
}

export const WINDOW_PARAM: ParamCodec<TimeWindow | null> = {
  parse: (raw) => {
    const [from, to] = (raw[0] ?? '').split('..');
    const start = Date.parse(from);
    if (Number.isNaN(start) || to === undefined) return null;
    if (to === '') return { from, to: null };
    return start < Date.parse(to) ? { from, to } : null;
  },
  format: (window) => (window ? `${window.from}..${window.to ?? ''}` : null),
};
