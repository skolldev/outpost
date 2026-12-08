describe('the pinned test time zone', () => {
  it('applies to Date in every runner, Stryker’s included', () => {
    expect(new Date(0).getTimezoneOffset()).toBe(-330);
  });

  it('applies to Intl formatting', () => {
    const hour = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23' });
    expect(hour.format(0)).toBe('05');
  });
});
