import { describe, expect, it } from 'vitest';
import { askEzyInstructions } from '../src/ask-ezy/prompt.js';

const base = {
  userName: 'Daniel',
  timeZone: 'Asia/Kuala_Lumpur',
  now: new Date('2026-10-30T02:00:00Z'),
  chat: null,
};

describe('askEzyInstructions', () => {
  it('keeps the fixed rules first and puts per-call values after them', () => {
    const text = askEzyInstructions({ ...base, isAdmin: true });
    expect(
      text.indexOf('Now is Friday, 30 October 2026, 10:00 (Asia/Kuala_Lumpur).'),
    ).toBeGreaterThan(text.indexOf('propose_ai_setup_change'));
    expect(text).toContain('You are talking to "Daniel", an admin');
    expect(text).not.toContain('The question is about one chat');
  });

  it('gives the clock, and in a setup turn the next 5-minute time (owner report 2026-11-28)', () => {
    const at = { ...base, now: new Date('2026-11-28T00:34:10Z') };
    const normal = askEzyInstructions({ ...at, isAdmin: true });
    expect(normal).toContain('Now is Saturday, 28 November 2026, 08:34 (Asia/Kuala_Lumpur).');
    expect(normal).not.toContain('The next 5-minute time');
    const setup = askEzyInstructions({ ...at, isAdmin: true, maxAgents: 1, setup: true });
    expect(setup).toContain('The next 5-minute time is 08:35.');
    expect(setup).toContain('never a time that has passed');
    // On a step it moves to the next one, across midnight in the business zone.
    const midnight = { ...base, now: new Date('2026-11-28T15:55:00Z'), isAdmin: true, setup: true };
    expect(askEzyInstructions(midnight)).toContain('The next 5-minute time is 00:00.');
  });

  it('tells a team member they cannot change the agent and gives them a message for their admin', () => {
    const text = askEzyInstructions({ ...base, isAdmin: false });
    expect(text).toContain('cannot change the AI agent');
    expect(text).toContain('a short message they can send to their admin');
  });

  it('setup turn: asks one unknown at a time, agent first, never a vague choice, never a time zone', () => {
    const text = askEzyInstructions({ ...base, isAdmin: true, maxAgents: 1, setup: true });
    expect(text).toContain('Before any propose_* call');
    expect(text).toContain('One question = one unknown');
    expect(text).toContain('Ask about the agent first, then the chat, then the time');
    expect(text).toContain('Never a choice like "I\'ll clarify"');
    expect(text).toContain('always propose the agent AND its task in the same answer');
    expect(text).toContain('the last 4 digits of the number only');
    expect(text).toContain('Never ask for a time zone');
    expect(text).toContain('- question: {');
    expect(text).not.toContain('call start_setup');
    // The edition's limit is a per-call value: after the fixed rules.
    expect(text.indexOf('This app allows at most 1 AI agent.')).toBeGreaterThan(
      text.indexOf('task_proposal'),
    );
    expect(askEzyInstructions({ ...base, isAdmin: true, maxAgents: 3, setup: true })).toContain(
      'at most 3 AI agents.',
    );
  });

  it("setup turn: a group agent keeps the admin's own words, is never turned on, and lists the numbers last", () => {
    const text = askEzyInstructions({
      ...base,
      isAdmin: true,
      maxAgents: 3,
      setup: true,
      groupNumbers: [
        { id: 1, name: 'Kopi Apong' },
        { id: 2, name: 'Catering "KL"' },
      ],
    });
    expect(text).toContain('Setting up an AI agent for a WhatsApp group (propose_group_agent)');
    expect(text).toContain('in this order: number, then group, then job');
    expect(text).toContain('Never write, extend, shorten, translate or tidy them');
    expect(text).toContain('call propose_group_agent with fromProposalId');
    expect(text).toContain('Never offer to turn the agent on');
    expect(text).toContain('never offer to give the group to an existing agent');
    expect(text).toContain('- group_agent_proposal: {"id":"<groupAgentProposalId');
    // Per-call values stay after the fixed rules and blocks (prompt cache).
    const numbers =
      'WhatsApp numbers with groups (inboxId and name): 1 "Kopi Apong", 2 "Catering \\"KL\\"".';
    expect(text.indexOf(numbers)).toBeGreaterThan(text.indexOf('group_agent_proposal: {'));
    expect(askEzyInstructions({ ...base, isAdmin: true, setup: true, groupNumbers: [] })).toContain(
      'No WhatsApp number here has groups',
    );
    // Only the setup turn of an admin gets them.
    const normal = askEzyInstructions({
      ...base,
      isAdmin: true,
      groupNumbers: [{ id: 1, name: 'Kopi Apong' }],
    });
    expect(normal).not.toContain('WhatsApp numbers with groups');
    expect(normal).not.toContain('propose_group_agent');
    expect(normal).toContain('also one for a WhatsApp group');
  });

  it('normal turn: an admin hands setup over with start_setup; a member gets neither', () => {
    const admin = askEzyInstructions({ ...base, isAdmin: true, maxAgents: 1 });
    expect(admin).toContain('call start_setup and nothing else');
    // Improving an existing agent's answers stays on this turn (propose_ai_setup_change), never the setup turn.
    expect(admin).toContain('do not call start_setup: use propose_ai_setup_change');
    // A tested improvement becomes a change card (Apply) in the same answer, never a "Want me to propose?" chip.
    expect(admin).toContain('propose it in the same answer');
    expect(admin).toContain(
      'Never end with a question or follow-up such as "Want me to propose this?"',
    );
    expect(admin).not.toContain('Setting up agents and scheduled tasks');
    expect(admin).not.toContain('agent_proposal');
    expect(admin).not.toContain('This app allows');
    const member = askEzyInstructions({ ...base, isAdmin: false, maxAgents: 1, setup: true });
    expect(member).not.toContain('start_setup');
    expect(member).not.toContain('Setting up agents');
  });

  it('names the chat the question is about', () => {
    const text = askEzyInstructions({
      ...base,
      isAdmin: false,
      chat: { jid: '60123@s.whatsapp.net', name: 'Farah "F" Aziz' },
    });
    expect(text).toContain(
      'The question is about one chat: "Farah \\"F\\" Aziz" (chat id 60123@s.whatsapp.net).',
    );
  });
});
