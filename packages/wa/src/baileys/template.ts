import type { proto } from 'baileys';

/** WhatsApp's own "copy code" links in a one-time-code template; they are not a page to open. */
const CODE_LINK = /^https:\/\/(?:www\.)?whatsapp\.com\/otp\//i;

/** Not empty and trimmed parts, one blank line between them. */
const paragraphs = (parts: Array<string | null | undefined>): string =>
  parts
    .map((part) => part?.trim())
    .filter(Boolean)
    .join('\n\n');

/** Buttons that lead somewhere (a link or a phone number) as lines of text; quick replies have nothing to show. */
function buttonLines(buttons: proto.IHydratedTemplateButton[] | null | undefined): string {
  return (buttons ?? [])
    .flatMap(({ urlButton, callButton }) => {
      const target = urlButton?.url ?? callButton?.phoneNumber;
      if (!target || CODE_LINK.test(target)) return [];
      const label = (urlButton?.displayText ?? callButton?.displayText)?.trim();
      return [label ? `${label}: ${target}` : target];
    })
    .join('\n');
}

/**
 * A business that writes through the WhatsApp Business API sends a template: header, body, footer and buttons in one
 * `templateMessage`. The inbox has no templates to show, so it becomes the ordinary message that says the same: a text, or
 * the header's photo, video or file with the text as its caption. Null when it holds nothing readable.
 */
export function templateContent(template: proto.Message.ITemplateMessage): proto.IMessage | null {
  const contextInfo = template.contextInfo;
  const hydrated = template.hydratedTemplate ?? template.hydratedFourRowTemplate;
  const interactive = template.interactiveMessageTemplate;
  const header = hydrated ?? interactive?.header;
  const text = hydrated
    ? paragraphs([
        hydrated.hydratedTitleText,
        hydrated.hydratedContentText,
        hydrated.hydratedFooterText,
        buttonLines(hydrated.hydratedButtons),
      ])
    : paragraphs([
        interactive?.header?.title,
        interactive?.header?.subtitle,
        interactive?.body?.text,
        interactive?.footer?.text,
      ]);
  if (header?.imageMessage)
    return { imageMessage: { ...header.imageMessage, caption: text, contextInfo } };
  if (header?.videoMessage)
    return { videoMessage: { ...header.videoMessage, caption: text, contextInfo } };
  if (header?.documentMessage)
    return { documentMessage: { ...header.documentMessage, caption: text, contextInfo } };
  return text ? { extendedTextMessage: { text, contextInfo } } : null;
}
