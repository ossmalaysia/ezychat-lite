import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import type { Chat, Inbox } from '@ezychat/shared';
import type * as shareTarget from '../pwa/share-target';
import { takeShare, type PendingShare } from '../pwa/share-target';
import { ShareHost, shareCounts } from './ShareDialog';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const store = vi.hoisted(() => ({
  share: null as PendingShare | null,
  read: vi.fn(),
  clear: vi.fn(),
}));
vi.mock('../pwa/share-target', async (original) => ({
  ...(await original<typeof shareTarget>()),
  readShare: store.read,
  clearShare: store.clear,
}));

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

const inbox = (id: number, name: string, removed = false): Inbox => ({
  id,
  name,
  tone: 'primary',
  number: '6012345678' + id,
  status: { state: 'open', me: null, qr: null, lastError: null },
  removed,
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
});
let n = 0;
const chat = (name: string, over: Partial<Chat> = {}): Chat => ({
  jid: `60${++n}@s.whatsapp.net`,
  inboxId: 1,
  waJid: `60${n}@s.whatsapp.net`,
  type: 'dm',
  name,
  avatarUrl: null,
  unreadCount: 0,
  lastMessageAt: 1,
  lastMessagePreview: null,
  status: 'open',
  assignedTo: null,
  updatedAt: 1,
  phone: null,
  lastInboundAt: null,
  ...over,
});

let inboxes: Inbox[];
let chats: Chat[];
let chatsFail: boolean;

function ChatPage() {
  return <p>chat {useParams().jid}</p>;
}
function Address() {
  const l = useLocation();
  return <p data-testid="address">{l.pathname + l.search}</p>;
}

function show(path: string) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === '/api/inboxes') return json({ inboxes, maxInboxes: 3, canAdd: false });
      if (url.startsWith('/api/chats?')) {
        if (chatsFail) return json({ error: { code: 'x', message: 'x' } }, 500);
        const q = new URL(url, 'http://x').searchParams.get('q')?.toLowerCase();
        return json({
          chats: q ? chats.filter((c) => c.name.toLowerCase().includes(q)) : chats,
          nextCursor: null,
        });
      }
      return json({ error: { code: 'not_found', message: 'x' } }, 404);
    }),
  );
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route
            path="/"
            element={
              <>
                <ShareHost />
                <Address />
              </>
            }
          />
          <Route path="/chats/:jid" element={<ChatPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const png = () => new File(['png'], 'photo.png', { type: 'image/png' });
const pdf = () => new File(['%PDF'], 'quote.pdf', { type: 'application/pdf' });

beforeAll(() => {
  const proto = Element.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => {};
  proto.releasePointerCapture ??= () => {};
  proto.scrollIntoView ??= () => {};
});
beforeEach(() => {
  n = 0;
  inboxes = [inbox(1, 'Kopi Apong')];
  chats = [chat('Aisha Rahman'), chat('Bakery group', { type: 'group' })];
  chatsFail = false;
  store.share = { text: 'Our December price list', files: [png()] };
  store.read.mockImplementation(() => Promise.resolve(store.share));
  store.clear.mockResolvedValue(undefined);
  vi.stubGlobal('caches', {});
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('Share to EzyChat', () => {
  it('asks which chat, then opens it with the share handed to its reply box', async () => {
    show('/?share=ok');
    const dialog = await screen.findByTestId('share-dialog');
    expect(screen.getByText(/1 photo and text will wait in the chat's reply box/)).toBeTruthy();
    expect(screen.getByTestId('share-limits')).toBeTruthy();
    // The query is gone, so a reload does not ask again.
    expect(screen.getByTestId('address').textContent).toBe('/');
    const user = userEvent.setup();
    await user.click(await within(dialog).findByRole('button', { name: /Aisha Rahman/ }));
    expect(await screen.findByText('chat 601@s.whatsapp.net')).toBeTruthy();
    expect(store.clear).toHaveBeenCalled();
    expect(takeShare('601@s.whatsapp.net')).toBe(store.share);
  });

  it('searches the chats and leaves out a removed number', async () => {
    inboxes = [inbox(1, 'Kopi Apong'), inbox(2, 'Online orders'), inbox(3, 'Old', true)];
    chats = [chat('Aisha Rahman'), chat('Ben Tan', { inboxId: 2 }), chat('Gone', { inboxId: 3 })];
    show('/?share=ok');
    const list = await screen.findByTestId('share-list');
    await waitFor(() => expect(within(list).getAllByTestId('share-row')).toHaveLength(2));
    expect(within(list).getByText('Online orders')).toBeTruthy();
    await userEvent.setup().type(screen.getByTestId('share-search'), 'ben');
    await waitFor(() => expect(within(list).getAllByTestId('share-row')).toHaveLength(1));
  });

  it('shows the empty and failed lists', async () => {
    chats = [];
    show('/?share=ok');
    expect(await screen.findByText('No chat found')).toBeTruthy();
    cleanup();
    chatsFail = true;
    show('/?share=ok');
    expect(await screen.findByText('Chats could not load. Try again.')).toBeTruthy();
  });

  it('Cancel removes the share and stays on the inbox', async () => {
    show('/?share=ok');
    await screen.findByTestId('share-dialog');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByTestId('share-dialog')).toBeNull());
    expect(store.clear).toHaveBeenCalled();
    expect(takeShare('601@s.whatsapp.net')).toBeNull();
  });

  it('says to share again when the share failed, is missing or cannot be read', async () => {
    show('/?share=failed');
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    cleanup();
    store.share = null;
    show('/?share=ok');
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2));
    cleanup();
    store.read.mockRejectedValueOnce(new Error('quota'));
    show('/?share=ok');
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(3));
    expect(toast.error).toHaveBeenLastCalledWith(
      'The share did not reach EzyChat. Please share it again.',
    );
    expect(screen.queryByTestId('share-dialog')).toBeNull();
  });

  it('does nothing without ?share=', async () => {
    show('/');
    await new Promise((r) => setTimeout(r, 20));
    expect(store.read).not.toHaveBeenCalled();
    expect(screen.queryByTestId('share-dialog')).toBeNull();
  });

  it('counts photos, other files and text', () => {
    expect(shareCounts({ text: 'hi', files: [png(), png(), pdf()] })).toEqual({
      photos: 2,
      files: 1,
      text: true,
    });
    expect(shareCounts({ text: '', files: [] })).toEqual({ photos: 0, files: 0, text: false });
  });
});
