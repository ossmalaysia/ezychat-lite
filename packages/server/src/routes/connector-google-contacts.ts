import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { GoogleContactsSettings } from '@ezychat/shared';
import { requireAdmin } from '../auth/guards.js';
import type { AppContext } from '../context.js';
import { getGoogleContacts } from '../connectors/google-contacts/service.js';
import { clientIp } from '../http/client-ip.js';
import { errors, parse } from '../http/errors.js';
import { escapeHtml, googleSignInRoutes, sendPage, withHostFlag } from './connectors.js';

const FakeModeBody = z.object({ state: z.enum(['ok', 'expired', 'unavailable']) });
const FakeContactBody = z.object({
  name: z.string().max(200).optional(),
  phone: z.string().max(40),
  company: z.string().max(200).optional(),
  email: z.string().max(200).optional(),
});

/**
 * Admin → Connectors → Google Contacts: sign-in, settings, Sync now and Disconnect (admins), and
 * Google's redirect back (this computer only, no session). No AI tool uses any of it.
 */
export default async function connectorGoogleContactsRoutes(app: FastifyInstance, ctx: AppContext) {
  const contacts = getGoogleContacts(ctx);
  const admin = { preHandler: requireAdmin(ctx) };
  const actor = (req: FastifyRequest) => ({ userId: req.user!.id, ip: clientIp(req) });

  app.get('/connectors/google-contacts', admin, async (req) =>
    withHostFlag(req, contacts.status()),
  );

  googleSignInRoutes(app, ctx, 'google-contacts', contacts);

  app.put('/connectors/google-contacts/settings', admin, async (req) => {
    const body = parse(GoogleContactsSettings, req.body ?? {});
    return withHostFlag(req, contacts.putSettings(body, actor(req)));
  });

  // Sync now: answers when the run ends (one run at a time; a second click joins it).
  app.post('/connectors/google-contacts/sync', admin, async (req) => {
    const state = contacts.status().state;
    if (state !== 'connected' && state !== 'unavailable')
      throw errors.conflict('Connect Google Contacts first');
    await contacts.sync();
    return withHostFlag(req, contacts.status());
  });

  app.post('/connectors/google-contacts/disconnect', admin, async (req) => {
    await contacts.disconnect(actor(req));
    return withHostFlag(req, contacts.status());
  });

  // Fake Google (--fake-wa only): the consent page, its states and test contacts.
  const fake = contacts.fake;
  if (!fake) return;

  app.get('/dev/fake-google-contacts/consent', async (req, reply) => {
    const raw = (req.query as { state?: unknown } | null)?.state;
    const state = typeof raw === 'string' ? raw : '';
    const allow = contacts.fakeConsent(state, true);
    const cancel = contacts.fakeConsent(state, false);
    if (!allow || !cancel)
      return sendPage(reply, 400, 'Sign-in link expired', '<p>Start the sign-in again.</p>');
    return sendPage(
      reply,
      200,
      'Fake Google sign-in',
      `<p>EzyChat (test) wants to see, edit, download and permanently delete your contacts.</p><p><a id="allow" href="${escapeHtml(allow)}">Allow</a><a id="cancel" href="${escapeHtml(cancel)}">Cancel</a></p>`,
    );
  });

  app.post('/dev/fake-google-contacts', admin, async (req) => {
    fake.mode = parse(FakeModeBody, req.body ?? {}).state;
    return withHostFlag(req, contacts.status());
  });

  app.post('/dev/fake-google-contacts/contacts', admin, async (req) => {
    const body = parse(FakeContactBody, req.body ?? {});
    const { phone, ...rest } = body;
    return { resourceName: fake.add({ ...rest, phones: [phone] }).resourceName };
  });

  app.get('/dev/fake-google-contacts/contacts', admin, async () => ({
    contacts: [...fake.contacts.values()].map((c) => ({
      resourceName: c.resourceName,
      name: c.name,
      company: c.company,
      email: c.email,
      phones: c.phones,
      inEzyChatGroup: c.groups.length > 0,
      deleted: c.deleted,
    })),
  }));
}
