import { describe, expect, it } from 'vitest';
import {
  ASK_EZY_ADMIN_QUESTION_CHARACTERS,
  ASK_EZY_PICTURE_BASE64_CHARS,
  ASK_EZY_QUESTION_CHARACTERS,
  AskEzyAnswer,
  AskEzyBlock,
  AskEzyEvent,
  AskEzyRequest,
  AskEzyStatus,
} from './ask-ezy';

const hours = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));

describe('Ask Ezy contract', () => {
  it('fills the defaults of a first question and refuses an empty or too long one', () => {
    expect(AskEzyRequest.parse({ question: ' How is my week? ' })).toEqual({
      question: 'How is my week?',
      history: [],
      chatJid: null,
      pictures: [],
    });
    expect(AskEzyRequest.safeParse({ question: '   ' }).success).toBe(false);
    expect(AskEzyRequest.safeParse({ question: 'x'.repeat(12_001) }).success).toBe(false);
    expect(AskEzyRequest.safeParse({ question: 'hi', extra: 1 }).success).toBe(false);
    const history = Array.from({ length: 13 }, () => ({ role: 'user', text: 'q' }));
    expect(AskEzyRequest.safeParse({ question: 'hi', history }).success).toBe(false);
  });

  it('takes at most 2 pictures of base64 within the size cap', () => {
    const picture = { base64: '/9j/4AAQ' };
    expect(
      AskEzyRequest.parse({ question: 'q', pictures: [picture, picture] }).pictures,
    ).toHaveLength(2);
    expect(
      AskEzyRequest.safeParse({ question: 'q', pictures: [picture, picture, picture] }).success,
    ).toBe(false);
    expect(
      AskEzyRequest.safeParse({ question: 'q', pictures: [{ base64: 'not base64!' }] }).success,
    ).toBe(false);
    expect(
      AskEzyRequest.safeParse({
        question: 'q',
        pictures: [{ base64: 'A'.repeat(ASK_EZY_PICTURE_BASE64_CHARS + 4) }],
      }).success,
    ).toBe(false);
    expect(
      AskEzyRequest.safeParse({ question: 'q', pictures: [{ base64: 'AAAA', mime: 'image/png' }] })
        .success,
    ).toBe(false);
  });

  it('reads an older status without the pictures flag as pictures readable', () => {
    expect(AskEzyStatus.parse({ connected: true })).toEqual({ connected: true, pictures: true });
    expect(AskEzyStatus.parse({ connected: true, pictures: false }).pictures).toBe(false);
  });

  it('accepts each of the seven block types', () => {
    const blocks = [
      {
        type: 'stats',
        items: [{ label: 'New customers', value: '18', change: '+4 vs last week', good: true }],
      },
      { type: 'bars', title: 'Hand-overs', rows: [{ label: 'Missing facts', count: 5 }] },
      { type: 'heatmap', title: 'Busy hours', hours },
      {
        type: 'chats',
        title: 'Waiting',
        chats: [
          {
            jid: '601@s.whatsapp.net',
            name: 'Priya',
            preview: 'Order?',
            wait: '42 min',
            assignee: null,
          },
        ],
      },
      {
        type: 'customer',
        jid: '601@s.whatsapp.net',
        name: 'Farah',
        facts: ['64 messages'],
        points: ['Orders on Fridays.'],
        open: [],
        next: 'Confirm the order.',
      },
      {
        type: 'change',
        id: 'c1',
        agent: 'Aina',
        title: 'Delivery to Bayan Lepas',
        target: 'context_text',
        itemName: 'Delivery areas',
        added: 1,
        removed: 0,
        before: 'A',
        after: 'A\nB',
        reason: 'Customers asked.',
        status: 'proposed',
      },
      { type: 'test', question: 'Q?', before: 'Old', after: 'New' },
    ];
    for (const b of blocks) expect(AskEzyBlock.safeParse(b).success, b.type).toBe(true);
  });

  it('accepts a question with 1-4 short choices and the setup cards', () => {
    const question = { type: 'question', text: 'Which Jee Fong?', choices: ['Jee Fong · …0084'] };
    expect(AskEzyBlock.safeParse(question).success).toBe(true);
    expect(AskEzyBlock.safeParse({ ...question, choices: [] }).success).toBe(false);
    expect(AskEzyBlock.safeParse({ ...question, choices: ['a', 'b', 'c', 'd', 'e'] }).success).toBe(
      false,
    );
    expect(AskEzyBlock.safeParse({ ...question, choices: ['x'.repeat(81)] }).success).toBe(false);
    expect(AskEzyBlock.safeParse({ ...question, note: 'Lite', tone: 'info' }).success).toBe(false);
    expect(
      AskEzyBlock.safeParse({
        type: 'agent_proposal',
        id: 'a1',
        name: 'Morning greeter',
        preset: 'custom',
        inboxName: 'Anchor MY',
        note: null,
        status: 'proposed',
      }).success,
    ).toBe(true);
    const task = {
      type: 'task_proposal',
      id: 't1',
      agent: 'Morning greeter',
      agentId: null,
      dependsOn: 'a1',
      name: 'Morning greeting',
      time: '09:00',
      dayRule: 'daily',
      days: [],
      chatName: 'Jee Fong',
      chatEnding: '0084',
      chatType: 'dm',
      instruction: 'Greet Jee Fong.',
      timeZone: 'Asia/Kuala_Lumpur',
      preview: null,
      before: { time: '08:30' },
      status: 'proposed',
    };
    expect(AskEzyBlock.safeParse(task).success).toBe(true);
    expect(AskEzyBlock.safeParse({ ...task, chatEnding: '+60123450084' }).success).toBe(false);
  });

  it("accepts a group agent card with the admin's long texts and refuses a broken one", () => {
    const card = {
      type: 'group_agent_proposal',
      id: 'g1',
      status: 'proposed',
      name: 'Reseller helper',
      instructions: 'Answer resellers.\n'.repeat(400),
      handoffRules: null,
      items: [{ name: 'Price list', preview: 'Latte RM 9', characters: 10 }],
      inboxName: 'Kopi Apong',
      groupName: 'Resellers KL',
      listen: true,
    };
    const parsed = AskEzyBlock.parse(card);
    // Older servers send no member count: the card shows the group without it.
    expect(parsed.type === 'group_agent_proposal' && parsed.groupMembers).toBeNull();
    expect(AskEzyBlock.safeParse({ ...card, handoffRules: 'Hand over refunds.' }).success).toBe(
      true,
    );
    expect(AskEzyBlock.safeParse({ ...card, instructions: '' }).success).toBe(false);
    expect(AskEzyBlock.safeParse({ ...card, groupName: '' }).success).toBe(false);
    expect(
      AskEzyBlock.safeParse({ ...card, items: Array.from({ length: 21 }, () => card.items[0]) })
        .success,
    ).toBe(false);
  });

  it('takes a question up to the admin limit (the route keeps the shorter limit for others)', () => {
    expect(ASK_EZY_QUESTION_CHARACTERS).toBe(2000);
    expect(ASK_EZY_ADMIN_QUESTION_CHARACTERS).toBe(12_000);
    expect(AskEzyRequest.safeParse({ question: 'x'.repeat(12_000) }).success).toBe(true);
    expect(AskEzyRequest.safeParse({ question: 'x'.repeat(12_001) }).success).toBe(false);
  });

  it('refuses a heatmap that is not 7 × 24 and an unknown block type', () => {
    expect(
      AskEzyBlock.safeParse({ type: 'heatmap', title: 'x', hours: hours.slice(1) }).success,
    ).toBe(false);
    expect(AskEzyBlock.safeParse({ type: 'html', html: '<b>x</b>' }).success).toBe(false);
  });

  it('reads the stream lines', () => {
    expect(AskEzyEvent.parse({ type: 'step', key: 'get_stats', count: 1 }).type).toBe('step');
    expect(AskEzyEvent.safeParse({ type: 'step', label: 'free text' }).success).toBe(false);
    expect(AskEzyEvent.parse({ type: 'error', code: 'ai_timeout' })).toEqual({
      type: 'error',
      code: 'ai_timeout',
    });
    const answer = { text: 'Hi', blocks: [], steps: [], followUps: [] };
    // An answer from an older server has no `dropped`: it reads as 0 (nothing to warn about).
    expect(AskEzyAnswer.parse(answer)).toEqual({ ...answer, dropped: 0 });
    expect(AskEzyAnswer.parse({ ...answer, dropped: 2 }).dropped).toBe(2);
    expect(AskEzyEvent.safeParse({ type: 'answer', answer: { ...answer, text: '' } }).success).toBe(
      false,
    );
  });
});
