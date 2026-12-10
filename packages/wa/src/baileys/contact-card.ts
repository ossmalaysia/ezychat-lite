import type { proto } from 'baileys';

/**
 * WhatsApp contact cards (`contactMessage`, `contactsArrayMessage`): each card is a vCard. The inbox stores a card as
 * plain text, one block per contact: the name on the first line, then one phone number per line, with a blank line
 * between contacts. The inbox shows it as a card (message type `contact`); push, chat list and search read the text.
 */
export interface ContactCard {
  name: string;
  phones: string[];
}

const MAX_CONTACTS = 20;
const MAX_PHONES = 5;
const MAX_NAME = 100;

/** vCard text values escape `\,` `\;` `\\` and `\n`. */
function unescape(value: string): string {
  return value.replace(/\\([nN,;\\])/g, (_, c: string) => (c === 'n' || c === 'N' ? ' ' : c));
}

/** One line of plain text: no line breaks or control characters, trimmed and capped. */
function oneLine(value: string, max: number): string {
  const spaced = [...value].map((c) =>
    c.charCodeAt(0) < 32 || c === '\u007f' || c === '\u2028' || c === '\u2029' ? ' ' : c,
  );
  return spaced.join('').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Name and phone numbers of one vCard. A number with a WhatsApp ID (`waid`) keeps the shown form when it matches. */
export function parseVcard(
  vcard: string | null | undefined,
  displayName?: string | null,
): ContactCard | null {
  const lines = (vcard ?? '').replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  let fullName = '';
  const phones: string[] = [];
  for (const line of lines) {
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const head = line.slice(0, colon).replace(/^item\d+\./i, '');
    const field = head.split(';')[0]!.toUpperCase();
    const value = unescape(line.slice(colon + 1));
    if (field === 'FN' && !fullName) fullName = oneLine(value, MAX_NAME);
    else if (field === 'TEL' && phones.length < MAX_PHONES) {
      const waid = /;waid=(\d{5,20})/i.exec(head)?.[1];
      const shown = oneLine(value, 40);
      const digits = shown.replace(/\D/g, '');
      const phone =
        waid && digits !== waid
          ? '+' + waid
          : /^[+\d][\d\s\-().]*$/.test(shown) && digits.length >= 3
            ? shown
            : '';
      if (phone && !phones.includes(phone)) phones.push(phone);
    }
  }
  const name = oneLine(displayName ?? '', MAX_NAME) || fullName;
  if (!name && !phones.length) return null;
  return { name: name || phones[0]!, phones };
}

/** Every card of a contact message, in WhatsApp's order, or null when the message is not a contact card. */
export function contactCards(content: proto.IMessage): ContactCard[] | null {
  if (content.contactMessage) {
    const card = parseVcard(content.contactMessage.vcard, content.contactMessage.displayName);
    return card ? [card] : [];
  }
  if (content.contactsArrayMessage) {
    return (content.contactsArrayMessage.contacts ?? []).slice(0, MAX_CONTACTS).flatMap((c) => {
      const card = parseVcard(c.vcard, c.displayName);
      return card ? [card] : [];
    });
  }
  return null;
}

/** The stored text: name, then numbers, a blank line between contacts. */
export function contactCardText(cards: ContactCard[]): string {
  return cards.map((card) => [card.name, ...card.phones].join('\n')).join('\n\n');
}
