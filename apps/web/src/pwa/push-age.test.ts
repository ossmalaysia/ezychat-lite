import { describe, expect, it } from 'vitest';
import { isStalePush, PUSH_MAX_AGE_MS } from './push-age';

describe('isStalePush', () => {
  const now = 1_765_000_000_000;

  it('shows a push sent just now or within the window', () => {
    expect(isStalePush(now, now)).toBe(false);
    expect(isStalePush(now - 90_000, now)).toBe(false);
    expect(isStalePush(now - PUSH_MAX_AGE_MS, now)).toBe(false);
  });

  it('drops a push that waited longer than the window (a computer that was off)', () => {
    expect(isStalePush(now - PUSH_MAX_AGE_MS - 1, now)).toBe(true);
    expect(isStalePush(now - 6 * 60 * 60_000, now)).toBe(true);
  });

  it('shows a push from a device whose clock is behind the server', () => {
    expect(isStalePush(now + 60_000, now)).toBe(false);
  });

  it('shows a push from an older server that sends no time, or a bad one', () => {
    expect(isStalePush(undefined, now)).toBe(false);
    expect(isStalePush('1765000000000', now)).toBe(false);
    expect(isStalePush(Number.NaN, now)).toBe(false);
  });
});
