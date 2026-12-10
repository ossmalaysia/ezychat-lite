// Share to EzyChat from a phone (apps/web/src/pwa/share-target.ts): the manifest's share target posts to
// /share, the service worker keeps the share on the device and opens /?share=ok, the person picks a
// chat and its reply box holds the shared text and file. Nothing is sent.
import type { Page } from '@playwright/test';
import {
  customerJid,
  expect,
  expectNoHorizontalScroll,
  fakeIncoming,
  inboxHeading,
  test,
} from './helpers';

/** Posts a form to /share as Android's share sheet does: a POST page load with text and one file. */
async function shareFromPhone(page: Page, text: string): Promise<void> {
  await page.evaluate((shared) => {
    const form = document.createElement('form');
    form.method = 'POST';
    form.action = '/share';
    form.enctype = 'multipart/form-data';
    const field = document.createElement('input');
    field.name = 'text';
    field.value = shared;
    const files = document.createElement('input');
    files.type = 'file';
    files.name = 'files';
    const list = new DataTransfer();
    list.items.add(new File(['%PDF-1.4 demo'], 'price-list.pdf', { type: 'application/pdf' }));
    files.files = list.files;
    form.append(field, files);
    document.body.append(form);
    form.submit();
  }, text);
}

test.describe('Share to EzyChat', () => {
  // The share target is answered by the service worker, which the other specs block.
  test.use({ serviceWorkers: 'allow' });

  test('a share from the phone lands in the chosen chat as a draft', async ({
    page,
    baseURL,
  }, info) => {
    const jid = customerJid(info, 41);
    const name = `Share ${jid.slice(0, 12)}`;
    await page.goto('/');
    await expect(inboxHeading(page)).toBeVisible();
    await fakeIncoming(
      page,
      { chatJid: jid, text: 'Can I see your prices?', senderName: name },
      baseURL!,
    );
    // The service worker must control the page, as it does in the installed app.
    await page.evaluate(() => navigator.serviceWorker.ready);
    if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) await page.reload();
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

    await shareFromPhone(page, 'Our December price list');
    const dialog = page.getByTestId('share-dialog');
    await expect(dialog).toBeVisible();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByText(/1 file and text will wait in the chat's reply box/)).toBeVisible();
    await expectNoHorizontalScroll(page, 'share picker');
    await page.screenshot({ path: info.outputPath('share-picker.png') });

    await page.getByTestId('share-search').fill(name.slice(0, 12));
    await dialog.getByRole('button', { name: new RegExp(name) }).click();
    await expect(page).toHaveURL(new RegExp(`/chats/${encodeURIComponent(jid)}$`));
    const composer = page.getByLabel('Message', { exact: true });
    await expect(composer).toHaveValue('Our December price list');
    await expect(page.getByTestId('attachment-tray')).toContainText('price-list.pdf');
    await expectNoHorizontalScroll(page, 'share draft');
    await page.screenshot({ path: info.outputPath('share-draft.png') });
    // Nothing was sent: the chat still has only the customer's message.
    await expect(
      page.getByRole('log', { name: 'Messages' }).getByText('Our December price list'),
    ).toHaveCount(0);
    // The share is gone from the device once it reached the chat.
    expect(await page.evaluate(() => caches.has('ezy-share-v1'))).toBe(false);
  });

  test('a share that never reached the app asks to share again', async ({ page }) => {
    await page.goto('/?share=failed');
    await expect(inboxHeading(page)).toBeVisible();
    await expect(
      page.getByText('The share did not reach EzyChat. Please share it again.'),
    ).toBeVisible();
    await expect(page.getByTestId('share-dialog')).toHaveCount(0);
  });
});
