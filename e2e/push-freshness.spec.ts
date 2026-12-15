// A browser signed in on a new computer (or a computer that was off) must not show the alerts the
// person already read elsewhere, one by one. The service worker shows a fresh push and drops one that
// waited at the push service (apps/web/src/pwa/push-age.ts; the server also asks for a 2-minute TTL).
// The push is delivered with Chrome DevTools' "Push" (CDP ServiceWorker.deliverPushMessage).
import { expect, inboxHeading, test } from './helpers';

test.describe('Notifications on a new computer', () => {
  test.use({ serviceWorkers: 'allow' });

  test('a fresh push shows; old pushes waiting for this computer do not flood it', async ({
    page,
    context,
    baseURL,
  }, info) => {
    test.skip(
      info.project.name !== 'desktop-chromium',
      'Chrome DevTools push: desktop Chromium only',
    );
    await context.grantPermissions(['notifications'], { origin: baseURL });
    const cdp = await context.newCDPSession(page);
    const registrations: Array<{ registrationId: string; scopeURL: string }> = [];
    cdp.on('ServiceWorker.workerRegistrationUpdated', (e) =>
      registrations.push(...e.registrations),
    );
    await cdp.send('ServiceWorker.enable');

    await page.goto('/');
    await expect(inboxHeading(page)).toBeVisible();
    await page.evaluate(() => navigator.serviceWorker.ready);
    await expect.poll(() => registrations.length).toBeGreaterThan(0);
    const origin = new URL(baseURL!).origin;
    const registrationId = registrations.find((r) => r.scopeURL.startsWith(origin))!.registrationId;

    const shown = () =>
      page.evaluate(async () => {
        const reg = await navigator.serviceWorker.ready;
        return (await reg.getNotifications()).map((n) => `${n.title}: ${n.body}`);
      });
    const deliver = (title: string, tag: string, sentAt?: number) =>
      cdp.send('ServiceWorker.deliverPushMessage', {
        origin,
        registrationId,
        data: JSON.stringify({ title, body: 'Is the order ready?', url: '/', tag, sentAt }),
      });

    // Three alerts the person already read on the phone, sent hours ago while this computer was off.
    const hoursAgo = Date.now() - 3 * 60 * 60_000;
    await deliver('Old Ann', 'chat:old-1', hoursAgo);
    await deliver('Old Ben', 'chat:old-2', hoursAgo + 60_000);
    await deliver('Old Cara', 'chat:old-3', Date.now() - 11 * 60_000);
    // A message that arrives now.
    await deliver('New Dina', 'chat:new', Date.now());

    await expect.poll(shown).toEqual(['New Dina: Is the order ready?']);
    await page.screenshot({ path: info.outputPath('push-freshness.png') });
  });
});
