/* global document */
// Dev Build check of hidden one-time codes (message type `hidden_code`): the chat and the chat list say where the code
// is, it counts as unread but not in the statistics, it offers no reply or reaction, and nothing is sent for it.
// Needs a server with --mode dev --fake-wa on empty temp data. Saves the screens (demo data) when <outDir> is given.
// Usage: node e2e/devbuild-hidden-codes-check.mjs <port> [outDir]   (docs/dev-build-checks.md)
import { join } from 'node:path';
import { apiClient, checker } from './devbuild-client.mjs';
import { DEMO_ADMIN, launchBrowser, signInDemoAdmin } from './screens-common.mjs';

const BASE = `http://127.0.0.1:${Number(process.argv[2] ?? 7487)}`;
const outDir = process.argv[3];
const JID = '60155550199@s.whatsapp.net';
const LINES = {
  en: 'Open WhatsApp on your phone to see this code',
  ms: 'Buka WhatsApp pada telefon anda untuk melihat kod ini',
  'zh-CN': '请在手机上打开 WhatsApp 查看此验证码',
};
const api = apiClient(BASE);
const { check, finish } = checker();

const cookie = await signInDemoAdmin(BASE);
await api('POST', '/auth/login', {
  username: DEMO_ADMIN.username,
  password: DEMO_ADMIN.password,
});
const incoming = (body) =>
  api('POST', '/dev/fake-incoming', { chatJid: JID, senderName: 'Kedai Bank Demo', ...body });
await incoming({
  text: 'Card delivery\n\nYour new card arrives on *Friday*.\n\nTrack: https://bank.example/track',
});
const code = await incoming({ type: 'hidden_code', text: '' });
check(code.status === 200, 'a hidden code arrives', code.status);

const chat = (await api('GET', `/chats/${encodeURIComponent(JID)}`)).json.chat;
check(chat.lastMessagePreview === LINES.en, 'the chat list preview', chat.lastMessagePreview);
check(chat.unreadCount === 2, 'it counts as unread', chat.unreadCount);
const react = await api('PUT', `/messages/${encodeURIComponent(code.json.id)}/reaction`, {
  emoji: '👍',
});
check(react.status === 400, 'a reaction to it is refused', react.status);
const quote = await api('POST', `/chats/${encodeURIComponent(JID)}/messages`, {
  text: 'Hi',
  clientId: 'hidden-code-quote',
  quotedId: code.json.id,
});
check(quote.status === 400, 'a reply that quotes it is refused', quote.status);

const browser = await launchBrowser();
const [name, value] = cookie.split('=');
try {
  for (const [size, viewport] of [
    ['desktop', { width: 1280, height: 800 }],
    ['mobile', { width: 360, height: 780 }],
  ])
    for (const colorScheme of ['light', 'dark'])
      for (const locale of colorScheme === 'light' ? Object.keys(LINES) : ['en']) {
        const context = await browser.newContext({
          viewport,
          colorScheme,
          locale,
          deviceScaleFactor: 2,
        });
        await context.addCookies([{ name, value, url: BASE }]);
        const page = await context.newPage();
        const shot = `${size}${colorScheme === 'dark' ? '-dark' : ''}${locale === 'en' ? '' : `-${locale}`}`;
        await page.goto(`${BASE}/chats/${encodeURIComponent(JID)}`);
        const line = page.getByTestId('hidden-code');
        await line.waitFor();
        await line.getByText(LINES[locale]).waitFor();
        check((await line.innerText()).trim() === LINES[locale], `the line, ${shot}`);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
        );
        check(!overflow, `no horizontal scroll, ${shot}`);
        if (outDir && locale === 'en')
          await page.screenshot({ path: join(outDir, `hidden-code-${shot}.png`) });
        await context.close();
      }
} finally {
  await browser.close();
}
finish();
