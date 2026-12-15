// Screenshots of Settings → Contact sync (Google Contacts) and the Google Contacts line in Customer
// details, for the screen review and docs/screenshots/contact-sync. A fresh --fake-wa server: the real
// sign-in to the fake Google, then each Google state set through the fake (never real Google).
// Usage: node e2e/contact-sync-screens.mjs <port> <outDir>
/* global document, window -- used inside page.evaluate (runs in the browser) */
import { apiClient } from './devbuild-client.mjs';
import { DEMO_ADMIN, eachScreen, launchBrowser, screensArgs, shot } from './screens-common.mjs';

const { base: BASE, out: OUT } = screensArgs('docs/screenshots/contact-sync');
const api = apiClient(BASE);
if ((await api('GET', '/setup/status')).json.needsSetup)
  await api('POST', '/setup/admin', DEMO_ADMIN);
await api('POST', '/auth/login', { username: DEMO_ADMIN.username, password: DEMO_ADMIN.password });
const C = '/connectors/google-contacts';
const enc = encodeURIComponent;
/** Only links into this local Dev Build are followed (the fake Google lives there). */
const local = (link) => {
  const url = new URL(link, BASE);
  if (url.origin !== BASE) throw new Error('Refusing a link outside the local Dev Build');
  return url.href;
};

const FARAH = '60123450011@s.whatsapp.net';
const AHMAD = '60123450022@s.whatsapp.net';
await api('POST', '/dev/fake-incoming', {
  chatJid: FARAH,
  text: 'Hi, catering for 30?',
  senderName: 'Farah 🌸',
});
await api('POST', '/dev/fake-incoming', {
  chatJid: AHMAD,
  text: 'Is the shop open today?',
  senderName: 'Ahmad',
});
await api('POST', '/dev/fake-google-contacts/contacts', {
  name: 'Farah Aziz',
  company: 'Farah Catering Co',
  email: 'farah@example.com',
  phone: '+60 12-345 0011',
});

async function connect() {
  const start = (await api('POST', `${C}/connect`, {})).json;
  const html = await (await fetch(local(start.authorizationUrl))).text();
  const allow = /id="allow" href="([^"]+)"/.exec(html)[1].replaceAll('&#38;', '&');
  await fetch(local(allow));
  for (let i = 0; i < 40; i++) {
    const s = (await api('GET', C)).json;
    if (s.lastSync && !s.syncing) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('the first sync did not finish');
}

const browser = await launchBrowser();
const problems = [];
const top = (page) =>
  page.evaluate(() => {
    document.querySelector('[data-testid="admin-main"]')?.scrollTo(0, 0);
    window.scrollTo(0, 0);
  });
const take = (stage, run) =>
  eachScreen(browser, BASE, api.headers().cookie, async (ctx, tag) => {
    const page = await ctx.newPage();
    page.on('pageerror', (e) => problems.push(`${stage} ${tag} pageerror: ${e.message}`));
    await run(page, tag);
  });

// 1. Not connected: Overview and the phone Settings list with the new row.
await take('off', async (page, tag) => {
  await page.goto('/admin/contact-sync');
  await page.getByRole('button', { name: 'Connect Google Contacts' }).waitFor();
  await shot(page, OUT, problems, tag, 'overview-disconnected');
  await page.goto('/admin/contact-sync?tab=settings');
  await page.getByText('Connect Google Contacts first').waitFor();
  await shot(page, OUT, problems, tag, 'settings-disconnected');
  if (tag.startsWith('mobile')) {
    await page.goto('/admin');
    await page.getByTestId('settings-home').waitFor();
    await shot(page, OUT, problems, tag, 'settings-menu');
  }
});

// 2. Signed in and synced.
await connect();
await api('PUT', `/chats/${enc(AHMAD)}/profile`, {
  name: 'Ahmad Tan',
  company: '',
  email: '',
  otherPhone: '',
  address: '',
  tags: [],
});
await api('POST', `${C}/sync`);
await take('on', async (page, tag) => {
  await page.goto('/admin/contact-sync');
  const account = page.getByTestId('google-contacts-account');
  await account.getByTestId('google-contacts-last-sync').waitFor();
  await account.scrollIntoViewIfNeeded();
  await shot(page, OUT, problems, tag, 'overview-connected');
  await page.goto('/admin/contact-sync?tab=settings');
  await page.getByTestId('google-contacts-settings').waitFor();
  await shot(page, OUT, problems, tag, 'settings-connected');
  await page.goto('/admin/contact-sync');
  await page.getByRole('button', { name: 'Disconnect' }).click();
  await page.getByRole('alertdialog').waitFor();
  await shot(page, OUT, problems, tag, 'disconnect-confirm');
  for (const [jid, file] of [
    [FARAH, 'customer-from-google'],
    [AHMAD, 'customer-saved-to-google'],
  ]) {
    await page.goto(`/chats/${enc(jid)}`);
    await page.getByRole('button', { name: 'Customer details', exact: true }).click();
    await page.getByTestId('customer-google-contact').waitFor();
    await shot(page, OUT, problems, tag, file);
  }
});

// 3. Google problems.
for (const state of ['expired', 'unavailable']) {
  await api('POST', '/dev/fake-google-contacts', { state });
  await api('POST', `${C}/sync`);
  await take(state, async (page, tag) => {
    await page.goto('/admin/contact-sync');
    await page
      .getByTestId('google-contacts-last-sync')
      .or(page.getByText(/Google ended/))
      .first()
      .waitFor();
    await top(page);
    await page.getByTestId('google-contacts-account').scrollIntoViewIfNeeded();
    await shot(page, OUT, problems, tag, `overview-${state}`);
  });
}
await api('POST', '/dev/fake-google-contacts', { state: 'ok' });

await browser.close();
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`Saved to ${OUT}`);
