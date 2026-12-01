import { TraceFilters, TransactionGroupDetailFilters } from './models';
import { toQueryParams } from './query-params';

describe('toQueryParams', () => {
  it('passes set filters through under their wire names', () => {
    expect(
      toQueryParams<TraceFilters>({
        project: [1, 2],
        environment: ['prod'],
        release: 'shop@1.0.0',
        min_duration: 42,
        has_errors: true,
      }),
    ).toEqual({
      project: [1, 2],
      environment: ['prod'],
      release: 'shop@1.0.0',
      min_duration: 42,
      has_errors: true,
    });
  });

  it('leaves out filters that narrow nothing', () => {
    expect(
      toQueryParams<TraceFilters>({
        project: [],
        environment: undefined,
        release: '',
        query: '',
        has_errors: false,
      }),
    ).toEqual({});
  });

  it('leaves out a null op so the server resolves the null-op group', () => {
    expect(
      toQueryParams<TransactionGroupDetailFilters>({ project: 3, name: '/checkout', op: null }),
    ).toEqual({ project: 3, name: '/checkout' });
  });

  it('keeps 0, which is a real bound', () => {
    expect(toQueryParams<TraceFilters>({ min_duration: 0 })).toEqual({ min_duration: 0 });
  });
});
