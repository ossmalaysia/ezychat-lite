/**
 * A WhatsApp contact card (message type `contact`). The text is one block per contact: the name on the first line,
 * then one phone number per line, with a blank line between contacts (packages/wa/src/baileys/contact-card.ts).
 */
export interface SharedContact {
  name: string;
  phones: string[];
}

const PHONE = /^\+?[\d\s\-().]+$/;

/** The contacts of a card's text; lines that are not phone numbers are left out. */
export function parseContactCard(text: string | null | undefined): SharedContact[] {
  return (text ?? '').split(/\r?\n\s*\r?\n/).flatMap((block) => {
    const [name = '', ...rest] = block.split(/\r?\n/).map((line) => line.trim());
    const phones = rest.filter((line) => PHONE.test(line) && line.replace(/\D/g, '').length >= 3);
    return name ? [{ name, phones }] : [];
  });
}

/** The number to start a chat with: +digits, or null when it has too few or too many digits for a full number. */
export function chatPhone(phone: string): string | null {
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
}

/** The names a quote shows for a card: "Khairi IT" or "Khairi IT, Aina". */
export function contactNames(text: string | null | undefined): string {
  return parseContactCard(text)
    .map((c) => c.name)
    .join(', ');
}
