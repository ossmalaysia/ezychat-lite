import {
  chatHref,
  expect,
  expectNoHorizontalScroll,
  inboxHeading,
  projectTag,
  test,
} from './helpers';

/**
 * WhatsApp polls (docs/polls.md) with the fake phone: a teammate creates a poll in a group, votes arrive live
 * and quietly, View votes names who chose what, and the agent's Polls switch is kept. No model is called.
 */
test('create a poll in a group, then votes show live and stay quiet', async ({
  page,
  baseURL,
}, info) => {
  const tag = projectTag(info).replace(/\D/g, '').padStart(2, '0').slice(-2);
  const groupJid = `1203630999000${tag}@g.us`;
  const group = `Shift team ${tag}`;
  const origin = { Origin: new URL(baseURL!).origin };
  await page.goto('/');
  await expect(inboxHeading(page)).toBeVisible();
  const made = await page.request.post('/api/dev/fake-group', {
    headers: origin,
    data: {
      groupJid,
      name: group,
      generated: 3,
      members: [{ phone: `601622166${tag}`, name: 'Nurul Huda', role: 'admin' }],
    },
  });
  expect(made.status(), await made.text()).toBe(200);
  await page.request.post('/api/dev/fake-incoming', {
    headers: origin,
    data: { chatJid: groupJid, text: 'Who is on duty?', senderName: 'Nurul Huda' },
  });

  await page.goto(chatHref(groupJid));
  const log = page.getByRole('log', { name: 'Messages' });
  await expect(log.getByText('Who is on duty?')).toBeVisible();
  const question = `Who can work on Saturday ${Date.now()}?`;
  await page.getByTestId('composer-poll').click();
  const form = page.getByRole('dialog', { name: 'Create poll' });
  const send = form.getByRole('button', { name: 'Send poll' });
  await expect(send).toBeDisabled();
  await form.getByLabel('Question').fill(question);
  await form.getByLabel('Answer 1').fill('Coming');
  await form.getByLabel('Answer 2').fill('Coming');
  await expect(form.getByText('This answer is already in the list.')).toBeVisible();
  await expect(send).toBeDisabled();
  await form.getByLabel('Answer 2').fill('Not coming');
  await form.getByRole('switch', { name: 'Allow several answers' }).click();
  await expectNoHorizontalScroll(page, 'create poll');
  await send.click();
  await expect(form).toHaveCount(0);

  await expect(log.getByText(question)).toBeVisible();
  const card = log.getByTestId('poll-card').last();
  await expect(card.getByText('Select one', { exact: true })).toBeVisible();
  await expect(card.getByText('No votes yet')).toBeVisible();

  // The fake phone delivers votes once WhatsApp took the poll.
  const messages = `/api/chats/${encodeURIComponent(groupJid)}/messages`;
  const stored = async () => {
    const r = (await (await page.request.get(messages)).json()) as {
      messages: { id: string; body: string | null; status: string }[];
    };
    const m = r.messages.find((x) => x.body === question);
    return m && !['pending', 'failed'].includes(m.status) ? m.id : null;
  };
  await expect.poll(stored, { timeout: 20_000 }).not.toBeNull();
  const messageId = (await stored())!;
  const vote = async (options: string[]) => {
    const r = await page.request.post('/api/dev/fake-poll-vote', {
      headers: origin,
      data: {
        messageId,
        options,
        senderJid: `601622166${tag}@s.whatsapp.net`,
        senderName: 'Nurul Huda',
      },
    });
    expect(r.status(), await r.text()).toBe(200);
  };
  await vote(['Coming']);
  await expect(card.getByRole('listitem').first()).toContainText('1 vote');
  await card.getByRole('button', { name: 'View votes' }).click();
  const votes = page.getByRole('dialog', { name: 'Poll votes' });
  await expect(votes.getByRole('region', { name: 'Coming', exact: true })).toContainText(
    'Nurul Huda',
  );
  await expectNoHorizontalScroll(page, 'poll votes');
  await page.keyboard.press('Escape');
  await expect(votes).toHaveCount(0);

  // Another choice replaces the first one; taking it back leaves no votes.
  await vote(['Not coming']);
  await expect(card.getByRole('listitem').nth(1)).toContainText('1 vote');
  await expect(card.getByRole('listitem').first()).toContainText('0 votes');
  await vote([]);
  await expect(card.getByText('No votes yet')).toBeVisible();

  // Votes are quiet: the chat stays read, and its line in the list is the poll.
  const chat = (await (
    await page.request.get(`/api/chats/${encodeURIComponent(groupJid)}`)
  ).json()) as { chat: { unreadCount: number; lastMessagePreview: string } };
  expect(chat.chat.unreadCount).toBe(0);
  expect(chat.chat.lastMessagePreview).toContain(question);
  await expectNoHorizontalScroll(page, 'poll in the chat');
});

test("the agent's Polls switch is off by default and keeps what an admin chose", async ({
  page,
  baseURL,
}, info) => {
  // Lite has one shared agent: one project changes it.
  test.skip(info.project.name !== 'desktop-chromium', 'one shared agent');
  const origin = { Origin: new URL(baseURL!).origin };
  await page.goto('/');
  await expect(inboxHeading(page)).toBeVisible();
  const list = async () =>
    ((await (await page.request.get('/api/ai/agents')).json()) as { agents: { id: number }[] })
      .agents;
  if (!(await list()).length)
    await page.request.post('/api/ai/agents', {
      headers: origin,
      data: {
        displayName: 'Help desk',
        enabled: false,
        preset: 'faq',
        instructions: 'Answer questions about the shop.',
        handoffRules: 'Hand over refunds.',
      },
    });
  await expect.poll(async () => (await list()).length, { timeout: 30_000 }).toBeGreaterThan(0);
  await page.goto(`/admin/members/ai/${(await list())[0]!.id}`);
  const toggle = page.getByTestId('agent-polls-switch');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect(
    page.getByTestId('agent-polls').getByText('Example for the instructions:'),
  ).toBeVisible();
  await page.reload();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
});
