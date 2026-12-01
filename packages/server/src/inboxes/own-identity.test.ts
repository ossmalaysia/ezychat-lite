import { describe, expect, it } from 'vitest';
import type { AppContext } from '../context.js';
import { ownIdentityKey, rememberOwnIdentity, type OwnIdentity } from './own-identity.js';

function fakeCtx() {
  const store = new Map<string, unknown>();
  let writes = 0;
  const settings = {
    get: <T>(key: string, fallback: T) => (store.has(key) ? (store.get(key) as T) : fallback),
    set: (key: string, value: unknown) => {
      writes++;
      if (value === undefined) store.delete(key);
      else store.set(key, value);
    },
  };
  return { ctx: { settings } as unknown as AppContext, store, writes: () => writes };
}

describe('rememberOwnIdentity', () => {
  it('saves the LID and name, keeps the last known ones when a status lacks them', () => {
    const { ctx, store } = fakeCtx();
    rememberOwnIdentity(ctx, 2, { lid: '81071886581878@lid', name: ' Jazz Tong ' });
    expect(store.get(ownIdentityKey(2))).toEqual({ lid: '81071886581878@lid', name: 'Jazz Tong' });
    rememberOwnIdentity(ctx, 2, { lid: null, name: '  ' });
    expect(store.get(ownIdentityKey(2))).toEqual<OwnIdentity>({
      lid: '81071886581878@lid',
      name: 'Jazz Tong',
    });
    rememberOwnIdentity(ctx, 2, { lid: '999@lid', name: 'New name' });
    expect(store.get(ownIdentityKey(2))).toEqual({ lid: '999@lid', name: 'New name' });
  });

  it('writes nothing when nothing changed', () => {
    const { ctx, writes } = fakeCtx();
    rememberOwnIdentity(ctx, 1, { lid: '1@lid', name: 'A' });
    rememberOwnIdentity(ctx, 1, { lid: '1@lid', name: 'A' });
    expect(writes()).toBe(1);
  });
});
