import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HIDDEN_CODE_PREVIEW, type Message } from '@ezychat/shared';
import { MemoryRouter } from 'react-router-dom';
import { i18n } from '../i18n';
import { MessageBubble, quotedPreview } from './MessageBubble';
import { forwardable } from './message-changes';

const code: Message = {
  id: 'CODE-1',
  chatJid: '60125550199@s.whatsapp.net',
  senderJid: '60125550199@s.whatsapp.net',
  senderName: 'Demo Bank',
  fromMe: false,
  sentByUserId: null,
  type: 'hidden_code',
  body: '',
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

const show = (message: Message) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <MessageBubble
          message={message}
          showSender={false}
          outboundLabel={null}
          quoted={null}
          onReply={vi.fn()}
          onReact={vi.fn()}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );

afterEach(cleanup);

describe('a one-time code that only the phone shows', () => {
  it('says where the code is, with nothing to reply to, react to or forward', () => {
    show(code);
    expect(screen.getByTestId('hidden-code').textContent).toBe(HIDDEN_CODE_PREVIEW);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(forwardable(code)).toBe(false);
  });

  it('keeps Reply on an ordinary message', () => {
    show({ ...code, type: 'text', body: 'Hello' });
    expect(screen.queryByTestId('hidden-code')).toBeNull();
    expect(screen.getAllByRole('button').length).toBeGreaterThan(0);
  });

  it('is quoted by the same line', () => {
    expect(quotedPreview(code, i18n.getFixedT('en', 'inbox'))).toBe(HIDDEN_CODE_PREVIEW);
  });
});
