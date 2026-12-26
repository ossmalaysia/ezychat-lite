import { createHash } from 'node:crypto';
import {
  decryptPollVote,
  jidNormalizedUser,
  normalizeMessageContent,
  type proto,
  type WAMessage,
} from 'baileys';
import type { WaPoll, WaPollVote } from '../types.js';
import { normalizeContactJid } from './contact-aliases.js';
import { jidType, msToNumber, reactor, toMs, type LongLike } from './mapping.js';

/**
 * WhatsApp polls. A vote (`pollUpdateMessage`) arrives encrypted with a key only the poll's own
 * `messageSecret` gives, and names each answer by the SHA-256 of its text. This Baileys version does
 * not decrypt votes, so it is done here; the secret is kept as an opaque `WaPoll.ref` the server
 * stores with the poll, so votes still open after a restart (the raw message cache is lost then).
 */

/** The name a vote uses for an answer: SHA-256 of its text (hex). */
export const pollOptionHash = (name: string): string =>
  createHash('sha256').update(name).digest('hex');

/** The poll of a message, whichever of WhatsApp's poll fields carries it. */
export function pollContent(
  content: proto.IMessage | null | undefined,
): proto.Message.IPollCreationMessage | null {
  if (!content) return null;
  return (
    content.pollCreationMessage ??
    content.pollCreationMessageV2 ??
    content.pollCreationMessageV3 ??
    content.pollCreationMessageV5 ??
    // V4 wraps the poll in another message.
    pollContent(content.pollCreationMessageV4?.message)
  );
}

const HASH = /^[0-9a-f]{64}$/i;

/** A poll's answers; a picture poll names them by WhatsApp's own `optionHash`. Null: nothing to vote on. */
export function mapPoll(msg: proto.IWebMessageInfo): WaPoll | null {
  const m = pollContent(normalizeMessageContent(msg.message));
  const options = (m?.options ?? []).flatMap((o) =>
    o.optionName
      ? [
          {
            name: o.optionName,
            hash:
              o.optionHash && HASH.test(o.optionHash)
                ? o.optionHash.toLowerCase()
                : pollOptionHash(o.optionName),
          },
        ]
      : [],
  );
  if (!m || !options.length) return null;
  const ref = encodePollRef(msg);
  return {
    options,
    selectable: Math.max(0, m.selectableOptionsCount ?? 0),
    ...(ref ? { ref } : {}),
  };
}

const bare = (jid: string | null | undefined): string | null =>
  jid ? jidNormalizedUser(jid) || null : null;
const unique = (list: (string | null | undefined)[]): string[] => [
  ...new Set(list.map(bare).filter((jid): jid is string => !!jid)),
];

/** Every known form (phone number and LID) of who sent a message; `own` for the linked number. */
function senderForms(
  key: proto.IMessageKey,
  own: readonly (string | null | undefined)[],
): string[] {
  if (key.fromMe) return unique([...own]);
  const k = key as WAMessage['key'];
  return k.participant
    ? unique([k.participant, k.participantAlt])
    : unique([k.remoteJid, k.remoteJidAlt]);
}

interface PollRef {
  secret: Uint8Array;
  fromMe: boolean;
  /** Every known form of the poll's author; empty when it is the linked number. */
  authors: string[];
}

/** What opens this poll's votes, as a string for the server to keep; null when WhatsApp sent no secret. */
export function encodePollRef(msg: proto.IWebMessageInfo): string | null {
  const secret =
    msg.message?.messageContextInfo?.messageSecret ??
    normalizeMessageContent(msg.message)?.messageContextInfo?.messageSecret ??
    msg.messageSecret;
  if (!secret?.length || !msg.key) return null;
  return JSON.stringify({
    s: Buffer.from(secret).toString('base64'),
    me: !!msg.key.fromMe,
    by: msg.key.fromMe ? [] : senderForms(msg.key, []),
  });
}

export function decodePollRef(ref: string): PollRef | null {
  try {
    const v = JSON.parse(ref) as { s?: unknown; me?: unknown; by?: unknown };
    if (typeof v?.s !== 'string' || !Array.isArray(v.by)) return null;
    const secret = Buffer.from(v.s, 'base64');
    if (!secret.length) return null;
    return {
      secret,
      fromMe: v.me === true,
      authors: v.by.filter((jid): jid is string => typeof jid === 'string'),
    };
  } catch {
    return null;
  }
}

/** Why a vote was not read (logged by kind only, never ids or names). */
export type PollVoteFailure = 'no_poll' | 'decrypt_failed';
export type PollVoteResult = { vote: WaPollVote } | { failure: PollVoteFailure; targetId: string };

/**
 * The vote a `pollUpdateMessage` carries, or why it cannot be read; null for every other message.
 * WhatsApp may name the author and the voter by phone number or by LID, so every known form of both is
 * tried: AES-GCM verifies each try, so a wrong form can never produce a false vote.
 */
export function mapPollVote(
  msg: proto.IWebMessageInfo,
  findRef: (pollId: string) => string | null | undefined,
  own: readonly (string | null | undefined)[],
): PollVoteResult | null {
  const update = normalizeMessageContent(msg.message)?.pollUpdateMessage;
  const targetId = update?.pollCreationMessageKey?.id;
  const chatJid = msg.key?.remoteJid;
  if (!update || !targetId || !msg.key || !chatJid || jidType(chatJid) === 'other') return null;
  const who = reactor(msg.key, chatJid);
  if (!who.fromMe && !who.senderJid) return null;
  const stored = findRef(targetId);
  const ref = stored ? decodePollRef(stored) : null;
  if (!ref) return { failure: 'no_poll', targetId };
  const { encPayload, encIv } = update.vote ?? {};
  if (!encPayload || !encIv) return { failure: 'decrypt_failed', targetId };

  let choice: proto.Message.IPollVoteMessage | null = null;
  const authors = ref.fromMe ? unique([...own]) : ref.authors;
  outer: for (const pollCreatorJid of authors)
    for (const voterJid of senderForms(msg.key, own)) {
      try {
        choice = decryptPollVote(
          { encPayload, encIv },
          { pollCreatorJid, pollMsgId: targetId, pollEncKey: ref.secret, voterJid },
        );
        break outer;
      } catch {
        // Another form of the author or the voter.
      }
    }
  if (!choice) return { failure: 'decrypt_failed', targetId };
  const alt =
    jidType(chatJid) === 'group'
      ? null
      : normalizeContactJid((msg.key as WAMessage['key']).remoteJidAlt);
  return {
    vote: {
      targetId,
      chatJid,
      chatJidAlt: alt && alt.endsWith('@lid') !== chatJid.endsWith('@lid') ? alt : null,
      ...who,
      senderName: who.fromMe ? null : (msg.pushName ?? null),
      hashes: hashesOf(choice),
      timestamp: msToNumber(
        update.senderTimestampMs as number | LongLike | null | undefined,
        toMs(msg.messageTimestamp as number | LongLike | null | undefined),
      ),
    },
  };
}

const hashesOf = (vote: proto.Message.IPollVoteMessage): string[] => [
  ...new Set((vote.selectedOptions ?? []).map((h) => Buffer.from(h).toString('hex'))),
];

/** Votes history sync keeps, already open, on the poll itself (`WebMessageInfo.pollUpdates`). */
export function mapStoredPollVotes(msg: proto.IWebMessageInfo): WaPollVote[] {
  const targetId = msg.key?.id;
  const chatJid = msg.key?.remoteJid;
  if (!targetId || !chatJid || jidType(chatJid) === 'other') return [];
  const fallback = toMs(msg.messageTimestamp as number | LongLike | null | undefined);
  return (msg.pollUpdates ?? []).flatMap((u) => {
    if (!u.pollUpdateMessageKey || !u.vote) return [];
    const who = reactor(u.pollUpdateMessageKey, chatJid);
    if (!who.fromMe && !who.senderJid) return [];
    return [
      {
        targetId,
        chatJid,
        chatJidAlt: null,
        ...who,
        senderName: null,
        hashes: hashesOf(u.vote),
        timestamp: msToNumber(
          u.senderTimestampMs as number | LongLike | null | undefined,
          fallback,
        ),
      },
    ];
  });
}
