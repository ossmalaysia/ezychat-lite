import type { FastifyInstance } from 'fastify';
import { CustomerProfileBody, CustomerTagsQuery } from '@ezychat/shared';
import { requireUser } from '../auth/guards.js';
import type { AppContext } from '../context.js';
import { clientIp } from '../http/client-ip.js';
import { parse } from '../http/errors.js';
import { chosenChats, scopeFor } from '../inboxes/access.js';
import { chatJidParam } from './chats.js';

/** Customer profiles (lead info) on direct chats: every signed-in teammate reads and edits. */
export default async function customerRoutes(app: FastifyInstance, ctx: AppContext) {
  const customers = ctx.services.customers;
  if (!customers) throw new Error('customer service not initialized');
  app.addHook('preHandler', requireUser(ctx));

  app.get('/chats/:jid/profile', async (req) =>
    customers.profile(chatJidParam(ctx, req), { isAdmin: req.user!.role === 'admin' }),
  );

  app.put('/chats/:jid/profile', async (req) =>
    customers.save(chatJidParam(ctx, req), parse(CustomerProfileBody, req.body), {
      userId: req.user!.id,
      ip: clientIp(req),
      isAdmin: req.user!.role === 'admin',
    }),
  );

  // Customer details: whether this customer is linked to a Google contact (Contact sync). A Disconnect
  // removes every link, so nothing shows then; never the contact itself.
  app.get('/chats/:jid/google-contact', async (req) => {
    const jid = chatJidParam(ctx, req);
    return (
      ctx.services.googleContacts?.linkOf(jid) ?? {
        linked: false,
        fromGoogle: [],
        createdByEzyChat: false,
      }
    );
  });

  app.get('/customer-tags', async (req) => {
    const { q } = parse(CustomerTagsQuery, req.query);
    // an agent limited to chosen chats learns only the tags of those chats
    const chosen = chosenChats(ctx, req.user!);
    if (chosen) return { tags: customers.suggestTags(q, [], [...chosen]) };
    const scope = scopeFor(ctx, req.user!);
    return { tags: customers.suggestTags(q, scope === 'all' ? undefined : [...scope]) };
  });
}
