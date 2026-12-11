import {
  chatHref,
  customerJid,
  expect,
  expectNoHorizontalScroll,
  fakeIncoming,
  test,
} from './helpers';

/**
 * Settings → Contact sync (Google Contacts) against the fake Google (--fake-wa): sign in through a
 * new window (fake consent page → our loopback callback), the first sync fills an empty customer from
 * the Google contact with the same number, Customer details says so, Settings saves, Disconnect.
 * The Google account is install-wide, so only the desktop project drives it; the phone projects check
 * the screen. Docs: docs/google-contacts.md.
 */

const DESKTOP = 'desktop-chromium';

test('Contact sync is its own Settings page, not a connector', async ({ page }) => {
  await page.goto('/admin/contact-sync');
  await expect(page.getByRole('heading', { level: 1, name: 'Contact sync' })).toBeVisible();
  await expect(
    page.getByText(/AI agents cannot read or change your Google Contacts/),
  ).toBeVisible();
  await expectNoHorizontalScroll(page, 'contact sync');
  await page.goto('/admin/connectors');
  await expect(page.getByTestId('connector-card-google-calendar')).toBeVisible();
  await expect(page.getByText('Google Contacts')).toHaveCount(0);
});

test('Google Contacts: sign in, first sync fills a customer, settings, disconnect', async ({
  page,
  context,
  baseURL,
}, info) => {
  test.skip(
    info.project.name !== DESKTOP,
    'the Google account is install-wide: one project drives it',
  );
  const origin = { origin: new URL(baseURL!).origin };
  const jid = customerJid(info, 61);
  await fakeIncoming(page, { chatJid: jid, text: 'Hi, is the shop open?' }, baseURL!);
  const added = await page.request.post('/api/dev/fake-google-contacts/contacts', {
    data: { name: 'Nurul Huda', phone: `+${jid.split('@')[0]}`, company: 'Huda Bakery' },
    headers: origin,
  });
  expect(added.ok(), await added.text()).toBe(true);

  await page.goto('/admin/contact-sync');
  const account = page.getByTestId('google-contacts-account');
  const [popup] = await Promise.all([
    context.waitForEvent('page'),
    account.getByRole('button', { name: 'Connect Google Contacts' }).click(),
  ]);
  await expect(page.getByTestId('google-signing-in')).toBeVisible();
  await popup.waitForURL(/\/api\/dev\/fake-google-contacts\/consent/);
  await popup.locator('#allow').click();
  await expect(popup.locator('h1')).toBeVisible();
  await popup.close();

  await expect(account.getByText('Working')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('google-contacts-last-sync')).toContainText('contacts read', {
    timeout: 15_000,
  });
  await account.getByRole('button', { name: 'Sync now' }).click();
  await expect(page.getByText('Sync finished.')).toBeVisible();

  // Customer details: the name and company came from Google, and the panel says so.
  await page.goto(chatHref(jid));
  await page.getByRole('button', { name: 'Customer details', exact: true }).click();
  const panel = page
    .getByRole('complementary', { name: 'Customer' })
    .or(page.getByRole('dialog', { name: 'Customer' }));
  await expect(panel.getByText('Huda Bakery')).toBeVisible();
  await expect(panel.getByTestId('customer-google-contact')).toHaveText(
    'From Google Contacts: name, company',
  );

  // Settings: save every new chat too, kept after a reload.
  await page.goto('/admin/contact-sync?tab=settings');
  const settings = page.getByTestId('google-contacts-settings');
  await settings.getByRole('switch', { name: 'Every new chat' }).click();
  await settings.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
  await page.reload();
  await expect(
    page.getByTestId('google-contacts-settings').getByRole('switch', { name: 'Every new chat' }),
  ).toHaveAttribute('aria-checked', 'true');

  // Disconnect (confirmed): what came from Google is removed again.
  await page.goto('/admin/contact-sync');
  await page.getByRole('button', { name: 'Disconnect' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Disconnect' }).click();
  await expect(page.getByText('Google Contacts disconnected')).toBeVisible();
  await expect(
    page.getByTestId('google-contacts-account').getByRole('button', {
      name: 'Connect Google Contacts',
    }),
  ).toBeVisible();
  await page.goto(chatHref(jid));
  await page.getByRole('button', { name: 'Customer details', exact: true }).click();
  await expect(panel.getByText('Huda Bakery')).toHaveCount(0);
  await expect(panel.getByTestId('customer-google-contact')).toHaveCount(0);
});
