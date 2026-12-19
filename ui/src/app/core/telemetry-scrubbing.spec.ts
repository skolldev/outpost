import { scrubUrls } from './telemetry-scrubbing';

describe('scrubUrls', () => {
  it.each([
    ['"http://outpost.test/invite/s3cret"', '"http://outpost.test/invite/:secret"'],
    ['"/reset/s3cret?x=1"', '"/reset/:secret"'],
    ['"/login?returnUrl=%2Finvite%2Fs3cret"', '"/login"'],
    ['"%2Freset%2Fs3cret"', '"%2Freset%2F:secret"'],
    ['{"a":"/issues?query=private","b":"kept?"}', '{"a":"/issues","b":"kept?"}'],
    ['"/issues/42"', '"/issues/42"'],
  ])('turns %s into %s', (text, scrubbed) => {
    expect(scrubUrls(text)).toBe(scrubbed);
  });
});
