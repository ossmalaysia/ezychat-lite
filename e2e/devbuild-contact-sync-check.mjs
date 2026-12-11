// Dev Build check of the Google Contacts sync (Settings → Contact sync) against the fake Google of a
// --fake-wa Dev Build: sign-in through the fake consent page and our loopback callback, the first sync
// both ways, the per-chat link Customer details reads, Sync now, settings, an expired and an
// unreachable Google, and Disconnect. Never calls real Google or a real WhatsApp number.
// Usage: node e2e/devbuild-contact-sync-check.mjs <port>   (fresh temp data dir; docs/dev-build-checks.md)
import { apiClient, checker, poll } from './devbuild-client.mjs';
import { DEMO_ADMIN } from './screens-common.mjs';

const port = Number(process.argv[2] ?? 7490);
const BASE = `http://127.0.0.1:${port}`;
const api = apiClient(BASE);
const { check, finish } = checker();
const enc = encodeURIComponent;
const C = '/connectors/google-contacts';
/** Only links into this local Dev Build are followed (the fake Google lives there). */
const local = (link) => {
  const url = new URL(link, BASE);
  if (url.origin !== BASE) throw new Error('Refusing a link outside the local Dev Build');
  return url.href;
};

if ((await api('GET', '/setup/status')).json.needsSetup)
  await api('POST', '/setup/admin', DEMO_ADMIN);
const login = await api('POST', '/auth/login', {
  username: DEMO_ADMIN.username,
  password: DEMO_ADMIN.password,
});
check(login.status === 200, 'signed in as the demo admin', login.status);

// Three customers: one Google knows by number, one Google knows under a number two contacts share,
// and one Google does not know.
const stamp = String(Date.now()).slice(-6);
const KNOWN = `6011${stamp}1@s.whatsapp.net`;
const SHARED = `6011${stamp}2@s.whatsapp.net`;
const NEW = `6011${stamp}3@s.whatsapp.net`;
const digits = (jid) => jid.split('@')[0];
for (const [jid, name] of [
  [KNOWN, 'Nurul WA'],
  [SHARED, 'Shared WA'],
  [NEW, 'Someone'],
])
  await api('POST', '/dev/fake-incoming', { chatJid: jid, text: 'Hi', senderName: name });
await api('POST', '/dev/fake-google-contacts/contacts', {
  name: 'Nurul Huda',
  company: 'Huda Bakery',
  phone: `+${digits(KNOWN)}`,
});
for (const name of ['Shared One', 'Shared Two'])
  await api('POST', '/dev/fake-google-contacts/contacts', { name, phone: `+${digits(SHARED)}` });

const before = (await api('GET', C)).json;
check(before.state === 'disconnected', 'starts disconnected', before.state);
const early = await api('POST', `${C}/sync`);
check(early.status === 409, 'Sync now before a sign-in is refused', early.status);
const noLink = (await api('GET', `/chats/${enc(KNOWN)}/google-contact`)).json;
check(
  noLink.linked === false,
  'Customer details link is empty before a sign-in',
  JSON.stringify(noLink),
);

// Sign-in: our server sends the browser to the (fake) Google consent page; Allow returns to our
// loopback callback, like Google does.
const start = await api('POST', `${C}/connect`, {});
check(start.status === 200, 'sign-in starts', start.status);
const consentUrl = new URL(local(start.json.authorizationUrl));
check(
  consentUrl.pathname === '/api/dev/fake-google-contacts/consent',
  'the sign-in goes to the fake Google consent page',
  consentUrl.pathname,
);
const consent = await fetch(local(consentUrl.href));
const html = await consent.text();
check(/delete your contacts/.test(html), 'the consent page asks for the contacts permission');
const allow = /id="allow" href="([^"]+)"/.exec(html)?.[1]?.replaceAll('&#38;', '&');
const callback = await fetch(local(allow));
check(callback.status === 200, 'Google returns to the loopback callback', callback.status);
const progress = await api('GET', `${C}/connect/${enc(start.json.requestId)}`);
check(progress.json.status === 'done', 'the sign-in is done', JSON.stringify(progress.json));

// The first sync starts with the sign-in.
const synced = await poll(async () => {
  const s = (await api('GET', C)).json;
  return s.lastSync && !s.syncing ? s : null;
}, 20_000);
check(synced?.state === 'connected', 'connected', synced?.state);
check(
  synced?.lastSync?.ok === true && synced.lastSync.kind === 'full',
  'first sync is a full read',
);
check(
  synced?.lastSync?.filled >= 1,
  'first sync filled a customer',
  JSON.stringify(synced?.lastSync),
);
check(synced?.lastSync?.ambiguous >= 1, 'the shared number is counted and left alone');
const known = (await api('GET', `/chats/${enc(KNOWN)}/profile`)).json.profile;
check(
  known.name === 'Nurul Huda' && known.company === 'Huda Bakery',
  'empty Customer details filled from Google by number',
  JSON.stringify(known),
);
const shared = (await api('GET', `/chats/${enc(SHARED)}/profile`)).json.profile;
check(!shared.name, 'a number two Google contacts share is not filled', shared.name);
const link = (await api('GET', `/chats/${enc(KNOWN)}/google-contact`)).json;
check(
  link.linked && link.fromGoogle.includes('name') && link.fromGoogle.includes('company'),
  'Customer details link names the values from Google',
  JSON.stringify(link),
);

// EzyChat → Google: a teammate names the new customer; it lands in Google in the EzyChat group.
const saved = await api('PUT', `/chats/${enc(NEW)}/profile`, {
  name: 'Ahmad Tan',
  company: '',
  email: 'ahmad@example.com',
  otherPhone: '',
  address: '',
  tags: [],
});
check(saved.status === 200, 'teammate saves a name', saved.status);
const created = await poll(async () => {
  const list = (await api('GET', '/dev/fake-google-contacts/contacts')).json.contacts;
  return list.find((c) => c.phones.some((p) => p.replace(/\D/g, '') === digits(NEW)));
}, 15_000);
check(
  created?.name === 'Ahmad Tan' && created.inEzyChatGroup,
  'the named customer is saved to Google in the EzyChat group',
  JSON.stringify(created ?? null),
);
const newLink = await poll(async () => {
  const l = (await api('GET', `/chats/${enc(NEW)}/google-contact`)).json;
  return l.createdByEzyChat ? l : null;
}, 10_000);
check(!!newLink, 'Customer details says EzyChat saved it to Google');

// A teammate's value is never overwritten by Google.
await api('PUT', `/chats/${enc(KNOWN)}/profile`, {
  name: 'Nurul (bakery)',
  company: 'Huda Bakery',
  email: '',
  otherPhone: '',
  address: '',
  tags: [],
});
const now = await api('POST', `${C}/sync`);
check(now.status === 200 && now.json.lastSync.ok, 'Sync now runs', now.status);
const kept = (await api('GET', `/chats/${enc(KNOWN)}/profile`)).json.profile;
check(kept.name === 'Nurul (bakery)', "Google never overwrites the team's value", kept.name);

// Settings.
const put = await api('PUT', `${C}/settings`, { saveNamed: true, saveEveryChat: true });
check(put.status === 200 && put.json.settings.saveEveryChat, 'settings saved', put.status);

// Google problems.
await api('POST', '/dev/fake-google-contacts', { state: 'unavailable' });
const down = await api('POST', `${C}/sync`);
check(down.json?.lastSync?.ok === false, 'an unreachable Google is reported, nothing lost');
await api('POST', '/dev/fake-google-contacts', { state: 'expired' });
await api('POST', `${C}/sync`);
const expired = (await api('GET', C)).json;
check(expired.state === 'expired', 'an expired sign-in asks to sign in again', expired.state);
await api('POST', '/dev/fake-google-contacts', { state: 'ok' });

// Disconnect forgets what came from Google; the team's own values stay.
const off = await api('POST', `${C}/disconnect`);
check(off.status === 200 && off.json.state === 'disconnected', 'disconnected', off.status);
const after = (await api('GET', `/chats/${enc(KNOWN)}/profile`)).json.profile;
check(after.name === 'Nurul (bakery)', "after Disconnect the team's own value stays", after.name);
check(!after.company, 'after Disconnect an unchanged value from Google is removed', after.company);
const gone = (await api('GET', `/chats/${enc(KNOWN)}/google-contact`)).json;
check(gone.linked === false, 'after Disconnect no customer is linked', JSON.stringify(gone));
const audit = (await api('GET', '/audit')).json?.entries ?? [];
const ours = audit.filter((e) => String(e.action).startsWith('google_contacts.'));
check(ours.length > 0, 'the audit log has the sync rows', ours.map((e) => e.action).join(','));
check(
  !/Nurul|Huda|Ahmad|ahmad@/.test(JSON.stringify(ours)),
  'the audit rows keep no names or emails',
);
finish();
