import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { Message, NewChatStatus } from '@ezychat/shared';
import { MessageBubble, quotedPreview } from './MessageBubble';
import { i18n } from '../i18n';

const json = (data: unknown) =>
  new Response(JSON.stringify(data), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

const card: Message = {
  id: 'C-1',
  chatJid: '120363000000000077@g.us',
  senderJid: '60124444444@s.whatsapp.net',
  senderName: 'Adrizal',
  fromMe: false,
  sentByUserId: null,
  type: 'contact',
  body: 'Khairi IT\n+60 12-345 6789\n\nOffice\n03-1234',
  mediaUrl: null,
  mediaMime: null,
  mediaName: null,
  mediaStatus: 'none',
  quotedId: null,
  status: 'delivered',
  error: null,
  timestamp: 1_700_000_000_000,
  clientId: null,
  reactions: [],
};

function show(status: NewChatStatus) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === '/api/new-chat') return json(status);
      if (url === '/api/inboxes')
        return json({
          inboxes: [
            {
              id: 1,
              name: 'Kopi Apong',
              tone: 'primary',
              number: '60123456789',
              status: { state: 'open', me: null, qr: null, lastError: null },
              removed: false,
              aiAgentId: null,
              type: 'linked_phone',
              capabilities: {
                qrLink: true,
                history: true,
                groups: true,
                replyWindowHours: null,
                templates: false,
                needsPublicUrl: false,
              },
            },
          ],
          maxInboxes: 1,
          canAdd: false,
        });
      return new Response('{}', { status: 404 });
    }),
  );
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <MessageBubble message={card} showSender outboundLabel={null} quoted={null} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

const allowed: NewChatStatus = {
  allowed: true,
  staffEnabled: false,
  dailyLimit: 20,
  perUserPerHour: 5,
  inboxes: [{ inboxId: 1, mode: 'check', usedToday: 0, countryCode: '60' }],
};

beforeAll(() => {
  const proto = Element.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => {};
  proto.releasePointerCapture ??= () => {};
  proto.scrollIntoView ??= () => {};
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('contact card', () => {
  it('shows each contact with its numbers, never the raw text, and Message opens New chat filled in', async () => {
    const user = show(allowed);
    const cards = screen.getAllByTestId('contact-card');
    expect(cards).toHaveLength(2);
    expect(within(cards[0]!).getByText('Khairi IT')).toBeTruthy();
    expect(within(cards[0]!).getByText('+60 12-345 6789')).toBeTruthy();
    expect(within(cards[1]!).getByText('03-1234')).toBeTruthy();
    // A number too short for a chat gets no Message button.
    expect(within(cards[1]!).queryByRole('button')).toBeNull();
    await user.click(await screen.findByRole('button', { name: 'Message Khairi IT' }));
    const dialog = await screen.findByRole('dialog', { name: 'New chat' });
    expect((within(dialog).getByLabelText('Phone number') as HTMLInputElement).value).toBe(
      '+60123456789',
    );
    expect((within(dialog).getByLabelText('Name (optional)') as HTMLInputElement).value).toBe(
      'Khairi IT',
    );
  });

  it('has no Message button for someone who may not start chats', async () => {
    show({ ...allowed, allowed: false, inboxes: [] });
    expect(await screen.findByText('Khairi IT')).toBeTruthy();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole('button', { name: 'Message Khairi IT' })).toBeNull();
  });

  it('quotes a card by its names', () => {
    expect(quotedPreview(card, i18n.getFixedT('en', 'inbox'))).toBe('Contact: Khairi IT, Office');
  });
});
