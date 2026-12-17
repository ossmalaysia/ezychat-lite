// A customer's edit from a current WhatsApp phone arrives as a secretEncryptedMessage (MESSAGE_EDIT); the
// adapter decrypts it with the original message's messageSecret (secret-edit.ts).
import { createCipheriv, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { proto, type WAMessage } from 'baileys';
import { mapWASecretEdit, secretEditKey } from './secret-edit.js';

const PN = '60111111111@s.whatsapp.net';
const LID = '123456789012345@lid';
const OWN = ['60122222222:13@s.whatsapp.net', '99887766554433:13@lid'];
const SECRET = randomBytes(32);

function seal(plain: Uint8Array, key: Buffer, aad?: Buffer) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  if (aad) cipher.setAAD(aad);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return { encPayload: Buffer.concat([body, cipher.getAuthTag()]), encIv: iv };
}

function original(key: Partial<WAMessage['key']>, secret: Uint8Array | null = SECRET): WAMessage {
  return {
    key: { id: 'ORIG1', fromMe: false, ...key },
    message: {
      conversation: 'old text',
      ...(secret ? { messageContextInfo: { messageSecret: secret } } : {}),
    },
    messageTimestamp: 1_700_000_000,
  } as WAMessage;
}

/** An edit message encrypted for `from` (original sender) and `editor`, as a phone sends it. */
function editMessage(
  key: Partial<WAMessage['key']>,
  opts: { from: string; editor: string; content?: proto.IMessage; aad?: boolean; type?: number },
): WAMessage {
  const content = opts.content ?? { conversation: 'new text' };
  const plain = proto.Message.encode(content).finish();
  const k = secretEditKey(SECRET, 'ORIG1', opts.from, opts.editor);
  const sealed = seal(plain, k, opts.aad ? Buffer.from(`ORIG1\u0000${opts.editor}`) : undefined);
  return {
    key: { id: 'EDIT1', fromMe: false, ...key },
    message: {
      secretEncryptedMessage: {
        targetMessageKey: { id: 'ORIG1', remoteJid: key.remoteJid },
        ...sealed,
        secretEncType: opts.type ?? proto.Message.SecretEncryptedMessage.SecretEncType.MESSAGE_EDIT,
      },
    },
    messageTimestamp: 1_700_000_090,
  } as WAMessage;
}

const cache = (...msgs: WAMessage[]) => {
  const byId = new Map(msgs.map((m) => [m.key.id!, m]));
  return (id: string) => byId.get(id);
};

describe('mapWASecretEdit', () => {
  it("applies a customer's encrypted edit in a direct chat", () => {
    const orig = original({ remoteJid: PN });
    const edit = editMessage({ remoteJid: PN }, { from: PN, editor: PN });
    const result = mapWASecretEdit(edit, cache(orig), OWN);
    expect(result).toEqual({
      change: {
        kind: 'edit',
        edit: expect.objectContaining({
          targetId: 'ORIG1',
          chatJid: PN,
          senderJid: PN,
          fromMe: false,
          body: 'new text',
          timestamp: 1_700_000_090_000,
        }),
      },
    });
  });

  it('finds the right form when WhatsApp names the person by LID and by phone number', () => {
    // Stored under the LID with the phone number as the alt; encrypted with the phone number forms.
    const orig = original({ remoteJid: LID, remoteJidAlt: PN } as Partial<WAMessage['key']>);
    const edit = editMessage({ remoteJid: LID, remoteJidAlt: PN } as Partial<WAMessage['key']>, {
      from: PN,
      editor: PN,
    });
    const result = mapWASecretEdit(edit, cache(orig), OWN);
    expect(result && 'change' in result && result.change.kind === 'edit').toBe(true);
  });

  it('reads the text inside a protocol message, and with the alternative AAD', () => {
    const orig = original({ remoteJid: PN });
    const content: proto.IMessage = {
      protocolMessage: {
        type: proto.Message.ProtocolMessage.Type.MESSAGE_EDIT,
        editedMessage: { extendedTextMessage: { text: 'edited inside' } },
      },
    };
    const edit = editMessage({ remoteJid: PN }, { from: PN, editor: PN, content, aad: true });
    const result = mapWASecretEdit(edit, cache(orig), OWN);
    expect(
      result && 'change' in result && result.change.kind === 'edit' && result.change.edit.body,
    ).toBe('edited inside');
  });

  it("applies the linked number's own edit (from the phone) with its own forms", () => {
    const orig = original({ remoteJid: PN, fromMe: true });
    const edit = editMessage(
      { remoteJid: PN, fromMe: true },
      { from: '60122222222@s.whatsapp.net', editor: '60122222222@s.whatsapp.net' },
    );
    const result = mapWASecretEdit(edit, cache(orig), OWN);
    expect(
      result && 'change' in result && result.change.kind === 'edit' && result.change.edit.fromMe,
    ).toBe(true);
  });

  it('says why an edit cannot be applied, without guessing', () => {
    const edit = editMessage({ remoteJid: PN }, { from: PN, editor: PN });
    expect(mapWASecretEdit(edit, cache(), OWN)).toEqual({ failure: 'no_original' });
    expect(mapWASecretEdit(edit, cache(original({ remoteJid: PN }, null)), OWN)).toEqual({
      failure: 'no_secret',
    });
    // Encrypted for another sender: no form verifies, so nothing is applied.
    const other = editMessage(
      { remoteJid: PN },
      { from: '60199999999@s.whatsapp.net', editor: PN },
    );
    expect(mapWASecretEdit(other, cache(original({ remoteJid: PN })), OWN)).toEqual({
      failure: 'decrypt_failed',
    });
    const image = editMessage(
      { remoteJid: PN },
      { from: PN, editor: PN, content: { imageMessage: {} } },
    );
    expect(mapWASecretEdit(image, cache(original({ remoteJid: PN })), OWN)).toEqual({
      failure: 'no_text',
    });
  });

  it('leaves every other message to its own path (event edits too)', () => {
    const event = editMessage(
      { remoteJid: PN },
      {
        from: PN,
        editor: PN,
        type: proto.Message.SecretEncryptedMessage.SecretEncType.EVENT_EDIT,
      },
    );
    expect(mapWASecretEdit(event, cache(original({ remoteJid: PN })), OWN)).toBeNull();
    expect(
      mapWASecretEdit(original({ remoteJid: PN }), cache(original({ remoteJid: PN })), OWN),
    ).toBeNull();
  });
});
