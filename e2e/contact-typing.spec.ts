import {
  chatHref,
  customerJid,
  expect,
  expectNoHorizontalScroll,
  inboxHeading,
  test,
} from './helpers';

test('the customer typing line shows only while their chat is open, and ends when they stop or send', async ({
  page,
  baseURL,
}, info) => {
  const jid = customerJid(info, 98);
  const origin = { Origin: new URL(baseURL!).origin };
  await page.goto('/');
  await expect(inboxHeading(page)).toBeVisible();
  const incoming = async (text: string) => {
    const r = await page.request.post('/api/dev/fake-incoming', {
      headers: origin,
      data: { chatJid: jid, senderName: 'Aishah Typing', text },
    });
    expect(r.status(), await r.text()).toBe(200);
  };
  const presence = async (state: string) => {
    const r = await page.request.post('/api/dev/fake-presence', {
      headers: origin,
      data: { chatJid: jid, state },
    });
    expect(r.status(), await r.text()).toBe(200);
    return (await r.json()) as { delivered: boolean };
  };
  await incoming('Hi, is the 2 pm slot free?');

  // Not open: the inbox does not follow the customer, so WhatsApp's typing never reaches the screen.
  expect((await presence('composing')).delivered).toBe(false);

  await page.goto(chatHref(jid));
  const log = page.getByRole('log', { name: 'Messages' });
  await expect(log.getByText('Hi, is the 2 pm slot free?')).toBeVisible();
  const line = page.getByText('Aishah Typing is typing…');
  // Opening the chat starts following it; wait until the server follows it, then the customer types.
  await expect.poll(async () => (await presence('paused')).delivered).toBe(true);
  await presence('composing');
  await expect(line).toBeVisible();
  await expectNoHorizontalScroll(page, 'customer typing line');
  await presence('paused');
  await expect(line).toHaveCount(0);

  // Their message ends the line at once, even before WhatsApp says they stopped.
  await presence('recording');
  await expect(line).toBeVisible();
  await incoming('Also Saturday?');
  await expect(log.getByText('Also Saturday?')).toBeVisible();
  await expect(line).toHaveCount(0);

  // Closing the chat stops forwarding at once: packages/server/test/contact-typing.test.ts.
});
