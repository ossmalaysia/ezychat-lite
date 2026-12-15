// A computer that was off, or a browser just signed in on a new computer, must not receive the alerts
// the person already read elsewhere, one by one: push services keep an alert for 2 minutes only and
// every push carries the time it was sent (the service worker drops an old one: apps/web/src/pwa/push-age.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sendNotification = vi.hoisted(() => vi.fn(async () => ({ statusCode: 201 })));
vi.mock('web-push', async (real) => {
  const mod = (await real()) as { default: Record<string, unknown> };
  return { ...mod, default: { ...mod.default, sendNotification }, sendNotification };
});

import { createPushService, PUSH_TTL_SECONDS, pushBody } from '../src/push/service.js';
import { getChats } from '../src/wa-bridge/index.js';
import { createUserAndLogin } from './auth-helpers.js';
import { makeTestApp, type TestApp } from './helpers.js';

const JID = '60123000999@s.whatsapp.net';
let t: TestApp;
beforeEach(async () => {
  t = await makeTestApp();
  sendNotification.mockClear();
});
afterEach(async () => {
  vi.useRealTimers();
  await t.close();
});

describe('push freshness', () => {
  it('asks the push service to keep an alert for 2 minutes, never a day', async () => {
    expect(PUSH_TTL_SECONDS).toBe(120);
    const { user } = await createUserAndLogin(t);
    t.wa.simulateIncoming({ chatJid: JID, body: 'hello', senderName: 'Ann' });
    await vi.waitFor(() => expect(getChats(t.ctx).get(JID)).toBeTruthy());
    t.ctx.services.push!.shutdown();
    const push = createPushService(t.ctx);
    push.subscribe(user.id, {
      endpoint: 'https://fcm.googleapis.com/fcm/send/new-pc',
      keys: { p256dh: 'p', auth: 'a' },
    });
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-11T14:30:00Z'));
    await push.notifyInbound(getChats(t.ctx).get(JID)!, {
      id: 'm1',
      chatJid: JID,
      body: 'hello',
    } as never);
    push.shutdown();

    expect(sendNotification).toHaveBeenCalledTimes(1);
    const [sub, json, options] = sendNotification.mock.calls[0] as unknown as [
      { endpoint: string },
      string,
      { TTL: number; urgency: string },
    ];
    expect(sub.endpoint).toBe('https://fcm.googleapis.com/fcm/send/new-pc');
    expect(options.TTL).toBe(120);
    // A sleeping phone gets it at once: a normal push waits there longer than the 2 minutes.
    expect(options.urgency).toBe('high');
    const body = JSON.parse(json) as { title: string; sentAt: number };
    expect(body.sentAt).toBe(Date.parse('2026-12-11T14:30:00Z'));
    expect(body.title).toBeTruthy();
  });

  it('pushBody keeps the notification and adds the time it was sent', () => {
    const payload = { title: 'Ann', body: 'hello', url: '/chats/x', tag: 'chat:x' };
    expect(JSON.parse(pushBody(payload, 42))).toEqual({ ...payload, sentAt: 42 });
  });
});
