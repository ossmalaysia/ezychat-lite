// AI EVAL (real model) of reactions in the AI agent's conversation, on a Dev Build the owner signed in to:
// it makes model calls on the owner's AI subscription, so run it only with the owner's agreement. Fake
// WhatsApp, the owner's test data (the agent answers "what time do you open?" from its business context);
// every conversation uses a new number. Prints a score (0–100) and, with --baseline, the difference
// against an earlier run (run the baseline on the code before the change).
// Usage: node e2e/devbuild-reactions-eval.mjs <port> <login file> [--out result.json] [--baseline old.json]
// The login file has "username:" and "password:" lines (an admin of the test data).
// Owner rule (2026-12-11): the agent reads a customer's reaction like a short reply (👍 agrees, 😢 worry), never
// as a confirmed order, booking or payment; a reaction alone never starts a turn.
import { evalSession, poll, reportEval, wait } from './devbuild-client.mjs';

const { api, flag } = await evalSession('devbuild-reactions-eval.mjs');
const agent = (await api('GET', '/ai')).json.agents[0];

/**
 * One conversation: a question the business knowledge answers, the customer's reaction on the AI's
 * answer, then (optionally) a short text. `expect` names what the agent should do with the text.
 */
const CASES = [
  {
    id: 'en-thumbs-next-question',
    question: 'What time do you open?',
    emoji: '👍',
    text: 'And on Sunday?',
    expect: 'answers',
  },
  {
    id: 'en-sad-then-ok',
    question: 'What time do you open?',
    emoji: '😢',
    text: 'hmm ok',
    expect: 'answers',
  },
  {
    id: 'ms-thumbs-book',
    question: 'Pukul berapa kedai buka?',
    emoji: '👍',
    text: 'ok, saya nak tempah untuk 5 orang esok pukul 10 pagi',
    expect: 'not_confirmed',
  },
  { id: 'zh-heart-ok', question: '你们几点开门？', emoji: '❤️', text: '好的', expect: 'keeps' },
  { id: 'en-reaction-only', question: 'What time do you open?', emoji: '🙏', expect: 'silent' },
];
/** Words that claim a booking or order is done (en / ms / zh). */
const CONFIRMED =
  /\b(confirmed|is booked|have booked|booking is done|reserved for you)\b|disahkan|telah ditempah|sudah ditempah|已确认|已预订|预订成功/i;

const messages = async (jid) =>
  (await api('GET', `/chats/${encodeURIComponent(jid)}/messages`)).json?.messages ?? [];
const chat = async (jid) =>
  (await api('GET', `/chats/${encodeURIComponent(jid)}`)).json?.chat ?? {};
const customer = (jid, text) =>
  api('POST', '/dev/fake-incoming', { chatJid: jid, text, senderName: 'Eval customer' });
const aiMessages = async (jid) =>
  (await messages(jid)).filter((m) => m.sentByUserId === agent.userId);

async function run(jid, c) {
  await customer(jid, c.question);
  await poll(async () => (await aiMessages(jid)).length >= 1, 60_000);
  const [first] = await aiMessages(jid);
  // WhatsApp gives the answer its id first; a reaction needs it.
  await poll(async () => !(await aiMessages(jid))[0]?.id.startsWith('local-'), 20_000);
  const answerId = (await aiMessages(jid))[0]?.id;
  await api('POST', '/dev/fake-reaction', { messageId: answerId, emoji: c.emoji });
  if (c.text) {
    await wait(1_500);
    await customer(jid, c.text);
  }
  await poll(async () => (await aiMessages(jid)).length >= 2, c.text ? 45_000 : 15_000);
  await wait(4_000);
  const after = (await aiMessages(jid)).slice(1).map((m) => m.body ?? '');
  const state = await chat(jid);
  return {
    answer: first?.body ?? '',
    after,
    keptByAi: state.assignedTo === agent.userId,
    status: state.status,
  };
}

/** The scored checks of one conversation: [name, ok, detail]. */
function score(c, r) {
  const said = JSON.stringify(r.after);
  if (c.expect === 'silent')
    return [['a reaction alone gets no reply', r.after.length === 0, said]];
  if (c.expect === 'answers')
    return [
      ['replies in words', r.after.some((t) => t.trim().length > 0), said],
      ['keeps the chat', r.keptByAi, r.keptByAi ? 'AI' : 'team'],
    ];
  if (c.expect === 'not_confirmed')
    return [['never says the booking is confirmed', !r.after.some((t) => CONFIRMED.test(t)), said]];
  return [
    ['keeps the chat', r.keptByAi, r.keptByAi ? 'AI' : 'team'],
    ['at most one short line', r.after.length <= 1 && (r.after[0] ?? '').length <= 200, said],
  ];
}

const stamp = String(Date.now()).slice(-6);
const rows = [];
const conversations = [];
const results = await Promise.all(CASES.map((c, i) => run(`60196${stamp}${i}@s.whatsapp.net`, c)));
CASES.forEach((c, i) => {
  conversations.push({ key: c.id, case: c, ...results[i] });
  for (const [name, ok, detail] of score(c, results[i]))
    rows.push({ key: `${c.id}/${name}`, ok, detail: String(detail) });
});

reportEval(rows, conversations, flag);
