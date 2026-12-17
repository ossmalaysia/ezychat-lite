import { describe, expect, it, vi } from 'vitest';
import type { Logger } from 'pino';
import { UNDECRYPTED_MAX, UNDECRYPTED_TTL_MS, undecryptedTracker } from './undecrypted.js';

function setup() {
  const info = vi.fn();
  let clock = 1_000;
  const t = undecryptedTracker({ info } as unknown as Logger, 2, () => clock);
  const lines = () => info.mock.calls.filter(([, m]) => m === 'wa dropped message arrived later');
  return { t, lines, tick: (ms: number) => (clock += ms) };
}

describe('undecrypted message tracker', () => {
  it('logs once when an undecrypted id arrives later, with ids and timing only', () => {
    const { t, lines, tick } = setup();
    t.remember('X1', 'no_message');
    tick(4_000);
    t.arrived('X1', 'live');
    t.arrived('X1', 'live');
    expect(lines().map(([o]) => o)).toEqual([
      { inboxId: 2, id: 'X1', detail: 'no_message', source: 'live', afterMs: 4_000 },
    ]);
  });

  it('stays quiet for an id it never saw and for one older than a day', () => {
    const { t, lines, tick } = setup();
    t.arrived('NEW', 'live');
    t.remember('OLD');
    tick(UNDECRYPTED_TTL_MS + 1);
    t.arrived('OLD', 'history');
    expect(lines()).toEqual([]);
  });

  it('keeps only the newest ids', () => {
    const { t, lines } = setup();
    for (let i = 0; i <= UNDECRYPTED_MAX; i++) t.remember(`I${i}`);
    t.arrived('I0', 'live');
    t.arrived(`I${UNDECRYPTED_MAX}`, 'live');
    expect(lines().map(([o]) => o.id)).toEqual([`I${UNDECRYPTED_MAX}`]);
  });
});
