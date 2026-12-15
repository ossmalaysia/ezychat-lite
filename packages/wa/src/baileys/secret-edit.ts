import { createDecipheriv, hkdfSync } from 'node:crypto';
import { jidNormalizedUser, normalizeMessageContent, proto, type WAMessage } from 'baileys';
import { changeBase, editedText, type LongLike, type WaProtocolChange } from './protocol.js';
import { toMs } from './mapping.js';

/**
 * A customer's edit from a current WhatsApp phone: a `secretEncryptedMessage` of type `MESSAGE_EDIT`
 * (docs/LEARNINGS.md, WhatsApp / Baileys), encrypted with a key that only the original message's
 * `messageSecret` gives. Baileys decrypts poll votes and event responses the same way but not edits.
 *
 * Key: HKDF-SHA256(ikm = the original's messageSecret, salt = 32 zero bytes, info = original id +
 * original sender + editor + "Message Edit"), 32 bytes; then AES-256-GCM over `encPayload` (the last
 * 16 bytes are the tag) with `encIv`. Senders are bare user JIDs (no device). WhatsApp may name a person
 * by phone number or by LID, so every known form of both is tried: GCM verifies each try, so a wrong
 * form can never produce a false edit.
 */
export const MESSAGE_EDIT_USE_CASE = 'Message Edit';

/** Why an encrypted edit was not applied (logged by kind only, never content or ids). */
export type SecretEditFailure = 'no_original' | 'no_secret' | 'decrypt_failed' | 'no_text';
export type SecretEditResult = { change: WaProtocolChange } | { failure: SecretEditFailure };

export function secretEditKey(
  secret: Uint8Array,
  targetId: string,
  originalSender: string,
  editor: string,
): Buffer {
  const info = Buffer.from(`${targetId}${originalSender}${editor}${MESSAGE_EDIT_USE_CASE}`);
  return Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(32), info, 32));
}

/** AES-256-GCM open; null when the tag does not verify (a wrong key or a broken payload). */
function open(payload: Uint8Array, key: Buffer, iv: Uint8Array, aad: Buffer | null): Buffer | null {
  if (payload.length <= 16) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    if (aad) decipher.setAAD(aad);
    decipher.setAuthTag(Buffer.from(payload.subarray(payload.length - 16)));
    return Buffer.concat([
      decipher.update(payload.subarray(0, payload.length - 16)),
      decipher.final(),
    ]);
  } catch {
    return null;
  }
}

const bare = (jid: string | null | undefined): string | null => {
  if (!jid) return null;
  try {
    return jidNormalizedUser(jid) || null;
  } catch {
    return null;
  }
};
const unique = (list: (string | null | undefined)[]) => [
  ...new Set(list.map(bare).filter((j): j is string => !!j)),
];

/** Every known form (phone number and LID) of who sent a message, by its key. */
function senderForms(
  key: proto.IMessageKey | null | undefined,
  own: readonly (string | null | undefined)[],
): string[] {
  if (!key) return [];
  if (key.fromMe) return unique([...own]);
  const k = key as WAMessage['key'];
  return key.participant
    ? unique([k.participant, k.participantAlt])
    : unique([k.remoteJid, k.remoteJidAlt]);
}

/**
 * The edit a `secretEncryptedMessage` of type `MESSAGE_EDIT` carries, or why it cannot be applied; null
 * for every other message (an event edit keeps its old path: the drop log names it). `findOriginal`
 * reads the adapter's cache of recent raw messages (WhatsApp allows an edit for 15 minutes); `own` holds
 * the linked number's forms for the linked number's own edits.
 */
export function mapWASecretEdit(
  msg: proto.IWebMessageInfo,
  findOriginal: (id: string) => WAMessage | undefined,
  own: readonly (string | null | undefined)[],
): SecretEditResult | null {
  const enc = normalizeMessageContent(msg.message)?.secretEncryptedMessage;
  if (!enc || enc.secretEncType !== proto.Message.SecretEncryptedMessage.SecretEncType.MESSAGE_EDIT)
    return null;
  const targetId = enc.targetMessageKey?.id;
  const base = targetId ? changeBase(msg, targetId) : null;
  if (!targetId || !base || !enc.encPayload || !enc.encIv) return { failure: 'no_original' };
  const original = findOriginal(targetId);
  if (!original) return { failure: 'no_original' };
  const secret = original.message?.messageContextInfo?.messageSecret;
  if (!secret || secret.length === 0) return { failure: 'no_secret' };

  let plain: Buffer | null = null;
  outer: for (const from of senderForms(original.key, own))
    for (const editor of senderForms(msg.key, own)) {
      const key = secretEditKey(secret, targetId, from, editor);
      for (const aad of [null, Buffer.from(`${targetId}\u0000${editor}`)]) {
        plain = open(enc.encPayload, key, enc.encIv, aad);
        if (plain) break outer;
      }
    }
  if (!plain) return { failure: 'decrypt_failed' };

  let decoded: proto.IMessage;
  try {
    decoded = proto.Message.decode(plain);
  } catch {
    return { failure: 'decrypt_failed' };
  }
  // The plaintext is the new message content, or a protocol message whose `editedMessage` holds it.
  const inner = normalizeMessageContent(decoded);
  const body = editedText(inner?.protocolMessage?.editedMessage ?? decoded);
  if (body === null) return { failure: 'no_text' };
  const timestamp = toMs(msg.messageTimestamp as number | LongLike | null | undefined);
  return { change: { kind: 'edit', edit: { ...base, body, timestamp } } };
}
