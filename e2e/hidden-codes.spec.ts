import { proto, type WAMessage } from 'baileys';
import { mapWAMessage } from '../packages/wa/src/baileys/mapping';
import {
  chatHref,
  chatItem,
  customerJid,
  expect,
  expectNoHorizontalScroll,
  inboxHeading,
  test,
} from './helpers';

// What a business sends as WhatsApp delivers it to a linked device: through the wire format and the
// real mapping, then through the fake phone into the inbox. Demo data only.
test('a hidden one-time code says where to look, and a business template shows its text', async ({
  page,
  baseURL,
}, info) => {
  const jid = customerJid(info, 97);
  const line = 'Open WhatsApp on your phone to see this code';
  const deliver = async (message: proto.IMessage, id: string) => {
    const received = mapWAMessage({
      key: { remoteJid: jid, fromMe: false, id },
      messageTimestamp: Math.floor(Date.now() / 1000),
      pushName: 'Demo Bank',
      message: proto.Message.decode(proto.Message.encode(message).finish()),
    } as WAMessage);
    expect(received, 'the mapping keeps the message').not.toBeNull();
    const r = await page.request.post('/api/dev/fake-incoming', {
      headers: { Origin: new URL(baseURL!).origin },
      data: {
        chatJid: jid,
        senderName: 'Demo Bank',
        type: received!.type,
        text: received!.body,
      },
    });
    expect(r.status(), await r.text()).toBe(200);
  };
  await page.goto('/');
  await expect(inboxHeading(page)).toBeVisible();

  await deliver(
    {
      templateMessage: {
        hydratedTemplate: {
          hydratedTitleText: 'Card delivery',
          hydratedContentText: 'Your new card arrives on Friday.',
          hydratedButtons: [
            { index: 0, urlButton: { displayText: 'Track', url: 'https://bank.example/track' } },
          ],
        },
      },
    },
    'TEMPLATE-1',
  );
  await deliver(
    {
      placeholderMessage: {
        type: proto.Message.PlaceholderMessage.PlaceholderType.MASK_LINKED_DEVICES,
      },
    },
    'CODE-1',
  );

  // The chat list says it without opening the chat.
  await expect(chatItem(page, jid)).toContainText(line);

  await page.goto(chatHref(jid));
  const log = page.getByRole('log', { name: 'Messages' });
  await expect(log.getByText('Your new card arrives on Friday.')).toBeVisible();
  await expect(log.getByRole('link', { name: 'https://bank.example/track' })).toBeVisible();
  const code = log.getByTestId('hidden-code');
  await expect(code).toHaveText(line);
  await expectNoHorizontalScroll(page, 'hidden code line');

  // The team can still write in the chat; the code itself offers nothing to reply to or react to.
  await page.getByRole('textbox', { name: /message/i }).fill('Thank you');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(log.getByText('Thank you')).toBeVisible();
});
