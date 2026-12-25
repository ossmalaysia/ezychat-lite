// WhatsApp polls: this Baileys version does not open votes, so poll.ts does, with the poll's own secret.
import { createCipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { proto, type WAMessage } from 'baileys';
import { BaileysAdapter } from './adapter.js';
import { mapWAMessage } from './mapping.js';
import { decodePollRef, encodePollRef, mapPollVote, mapStoredPollVotes } from './poll.js';

const GROUP = '120363000000000001@g.us';
const AUTHOR = '111111111111111@lid';
const VOTER_LID = '222222222222222@lid';
const VOTER_PN = '60111111111@s.whatsapp.net';
const OWN = ['60122222222:13@s.whatsapp.net', '99887766554433:13@lid'];
const OWN_LID = '99887766554433@lid';
const SECRET = randomBytes(32);
const sha = (s: string) => createHash('sha256').update(Buffer.from(s, 'utf8'));
const now = Math.floor(Date.now() / 1000);

function poll(key: Partial<WAMessage['key']> = {}, over: Partial<WAMessage> = {}): WAMessage {
  return {
    key: { id: 'POLL', remoteJid: GROUP, fromMe: false, participant: AUTHOR, ...key },
    message: {
      messageContextInfo: { messageSecret: SECRET },
      pollCreationMessageV3: {
        name: 'Sabtu?',
        options: [{ optionName: 'Hadir' }, { optionName: 'Tak' }],
        selectableOptionsCount: 1,
      },
    },
    messageTimestamp: now,
    ...over,
  } as WAMessage;
}

/** A vote sealed as a phone seals it, written apart from the code under test (WhatsApp's "Poll Vote" key). */
function vote(
  answers: string[],
  who: { author: string; voter: string; key?: Partial<WAMessage['key']> },
): WAMessage {
  const plain = proto.Message.PollVoteMessage.encode({
    selectedOptions: answers.map((a) => sha(a).digest()),
  }).finish();
  const prk = createHmac('sha256', new Uint8Array(32)).update(SECRET).digest();
  const key = createHmac('sha256', prk)
    .update(Buffer.from(`POLL${who.author}${who.voter}Poll Vote\u0001`))
    .digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`POLL\u0000${who.voter}`));
  const encPayload = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
  return {
    key: { id: 'VOTE', remoteJid: GROUP, fromMe: false, participant: VOTER_LID, ...who.key },
    pushName: 'Siti',
    message: {
      pollUpdateMessage: {
        pollCreationMessageKey: { id: 'POLL', remoteJid: GROUP },
        vote: { encPayload, encIv: iv },
        senderTimestampMs: 1_700_000_123_456,
      },
    },
    messageTimestamp: now,
  } as unknown as WAMessage;
}

describe('polls', () => {
  it('maps a poll of every WhatsApp poll field: question, answers and how many a person may choose', () => {
    const content = { name: 'Sabtu?', options: [{ optionName: 'Hadir' }, { optionName: 'Tak' }] };
    for (const [message, selectable] of [
      [{ pollCreationMessage: { ...content, selectableOptionsCount: 0 } }, 0],
      [{ pollCreationMessageV2: { ...content, selectableOptionsCount: 0 } }, 0],
      [{ pollCreationMessageV3: { ...content, selectableOptionsCount: 1 } }, 1],
      [{ pollCreationMessageV4: { message: { pollCreationMessage: content } } }, 0],
      [{ pollCreationMessageV5: { ...content, selectableOptionsCount: 1 } }, 1],
    ] as const) {
      const m = mapWAMessage(poll({}, { message } as Partial<WAMessage>));
      expect(m).toMatchObject({ type: 'poll', body: 'Sabtu?', media: null });
      expect(m?.poll).toEqual({
        options: [
          { name: 'Hadir', hash: sha('Hadir').digest('hex') },
          { name: 'Tak', hash: sha('Tak').digest('hex') },
        ],
        selectable,
      });
    }
  });

  it("keeps a picture answer's own hash, and shows no poll without answers", () => {
    const hash = 'AB'.repeat(32);
    const withHash = { name: 'Which?', options: [{ optionName: 'A', optionHash: hash }] };
    expect(
      mapWAMessage(poll({}, { message: { pollCreationMessageV3: withHash } }))?.poll?.options,
    ).toEqual([{ name: 'A', hash: hash.toLowerCase() }]);
    expect(mapWAMessage(poll({}, { message: { pollCreationMessage: { name: 'Q' } } }))).toBeNull();
  });

  it("opens a group member's vote on another member's poll from the stored ref alone", () => {
    const ref = mapWAMessage(poll())!.poll!.ref!;
    const result = mapPollVote(
      vote(['Hadir'], { author: AUTHOR, voter: VOTER_LID }),
      () => ref,
      OWN,
    );
    expect(result).toEqual({
      vote: {
        targetId: 'POLL',
        chatJid: GROUP,
        chatJidAlt: null,
        senderJid: VOTER_LID,
        senderJidAlt: null,
        senderName: 'Siti',
        fromMe: false,
        hashes: [sha('Hadir').digest('hex')],
        timestamp: 1_700_000_123_456,
      },
    });
  });

  it('tries the phone number when the vote was sealed with it, and our LID as the author', () => {
    const ref = encodePollRef(poll({ fromMe: true, participant: undefined }))!;
    const sealed = vote([], {
      author: OWN_LID,
      voter: VOTER_PN,
      key: { participantAlt: VOTER_PN },
    });
    // No answers: the vote was taken back.
    expect(mapPollVote(sealed, () => ref, OWN)).toMatchObject({
      vote: { senderJid: VOTER_LID, senderJidAlt: VOTER_PN, hashes: [] },
    });
  });

  it('never makes a vote up: unknown poll, wrong secret, broken payload, no voter', () => {
    const sealed = vote(['Tak'], { author: AUTHOR, voter: VOTER_LID });
    expect(mapPollVote(sealed, () => null, OWN)).toEqual({ failure: 'no_poll', targetId: 'POLL' });
    const wrong = JSON.stringify({ s: randomBytes(32).toString('base64'), by: [AUTHOR] });
    const failed = { failure: 'decrypt_failed', targetId: 'POLL' };
    expect(mapPollVote(sealed, () => wrong, OWN)).toEqual(failed);
    const ref = encodePollRef(poll())!;
    const empty = structuredClone(sealed);
    empty.message!.pollUpdateMessage!.vote = {};
    expect(mapPollVote(empty, () => ref, OWN)).toEqual(failed);
    expect(
      mapPollVote({ ...sealed, key: { ...sealed.key, participant: undefined } }, () => ref, OWN),
    ).toBeNull();
    expect(mapPollVote(poll(), () => ref, OWN)).toBeNull();
    for (const bad of ['', '{}', 'null', '{"s":"","by":[]}']) expect(decodePollRef(bad)).toBeNull();
    expect(encodePollRef(poll({}, { message: { conversation: 'x' } }))).toBeNull();
  });

  it('reads the votes history keeps on the poll, skipping one without a voter', () => {
    const update = (key: object, answers: string[]) => ({
      pollUpdateMessageKey: { remoteJid: GROUP, id: 'V', ...key },
      vote: { selectedOptions: answers.map((a) => sha(a).digest()) },
      senderTimestampMs: 5,
    });
    const votes = mapStoredPollVotes(
      poll({}, {
        pollUpdates: [
          update({ fromMe: true }, ['Hadir']),
          update({ fromMe: false, participant: VOTER_LID }, []),
          update({ fromMe: false }, ['Tak']),
          { vote: {} },
        ],
      } as Partial<WAMessage>),
    );
    expect(votes.map((v) => [v.fromMe, v.senderJid, v.hashes.length, v.timestamp])).toEqual([
      [true, null, 1, 5],
      [false, VOTER_LID, 0, 5],
    ]);
    expect(mapStoredPollVotes(poll({ id: undefined }))).toEqual([]);
  });
});

describe('BaileysAdapter polls', () => {
  function adapter(loadPollRef?: (id: string) => string | null) {
    const a = new BaileysAdapter({ authDir: 'unused-auth-dir', historyDays: 7, loadPollRef });
    const events: unknown[] = [];
    a.on('message', (m) => events.push(m.type));
    a.on('pollVote', (v, meta) => events.push([v.targetId, v.hashes.length, meta.source]));
    a.on('messageDropped', () => events.push('dropped'));
    return { a, events };
  }
  const member = () => vote(['Hadir'], { author: AUTHOR, voter: VOTER_LID });

  it('reports a vote after its poll, and a vote that came first once the poll arrives', () => {
    const { a, events } = adapter();
    a.handleUpsert([member()], 'notify');
    expect(events).toEqual([]);
    a.handleUpsert([poll()], 'notify');
    expect(events).toEqual(['poll', ['POLL', 1, 'live']]);
    a.handleUpsert([member()], 'notify');
    expect(events).toHaveLength(3);
  });

  it('opens a vote on a poll from before a restart with the ref the server kept', () => {
    const asked: string[] = [];
    const { a, events } = adapter((id) => {
      asked.push(id);
      return encodePollRef(poll());
    });
    a.handleUpsert([member()], 'notify');
    expect(asked).toEqual(['POLL']);
    expect(events).toEqual([['POLL', 1, 'live']]);
  });

  it('imports a poll and its votes from history', () => {
    const { a, events } = adapter();
    const old = poll({}, {
      pollUpdates: [
        {
          pollUpdateMessageKey: { fromMe: false, participant: VOTER_LID },
          vote: { selectedOptions: [sha('Tak').digest()] },
        },
      ],
    } as Partial<WAMessage>);
    a.onHistory({ chats: [], contacts: [], messages: [old] } as never);
    expect(events).toEqual(['poll', ['POLL', 1, 'history']]);
  });
});
