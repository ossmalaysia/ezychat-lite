import type { MessageStatus } from './enums.js';
import { z } from 'zod';
import {
  MessageReactionSchema,
  type Chat,
  type ChatEvent,
  type Message,
  type Note,
  type TunnelStatus,
  type WaStatus,
} from './models.js';
import type { MessagePollPayload } from './polls.js';
import type { InboxStatusPayload } from './inboxes.js';
import type { VoiceStatus } from './voice.js';
import type { GroupChangedPayload } from './groups.js';

export interface MessageStatusPayload {
  id: string;
  clientId: string | null;
  chatJid: string;
  status: MessageStatus;
  error: string | null;
  newId?: string;
}

/** A followed customer started or stopped typing (only for a direct chat a teammate has open; owner 2026-12-14). */
export interface ContactTypingPayload {
  chatJid: string;
  typing: boolean;
}

export interface TypingPayload {
  chatJid: string;
  userId: number;
  displayName: string;
}

/** Authenticated, recipient-targeted notification for connected desktop clients. */
export const NotificationPayload = z.object({
  title: z.string().max(200),
  body: z.string().max(1000),
  url: z.string().max(1024),
  tag: z.string().max(256),
});
export type NotificationPayload = z.infer<typeof NotificationPayload>;

/** The full, current reaction list of one message after someone reacted, changed or removed one. */
export const MessageReactionsPayload = z.object({
  chatJid: z.string(),
  messageId: z.string(),
  reactions: z.array(MessageReactionSchema),
});
export type MessageReactionsPayload = z.infer<typeof MessageReactionsPayload>;

/** An admin deleted a chat in EzyChat: drop it (and its messages) from every cache. */
export const ChatDeletedPayload = z.object({ jid: z.string() });
export type ChatDeletedPayload = z.infer<typeof ChatDeletedPayload>;

/** A linked phone logged out: every chat of this inbox is hidden; drop them from every cache. */
export const ChatsHiddenPayload = z.object({ inboxId: z.number().int().positive() });
export type ChatsHiddenPayload = z.infer<typeof ChatsHiddenPayload>;

export interface ServerToClientEvents {
  'notification:new': (notification: NotificationPayload) => void;
  'message:new': (m: Message) => void;
  'message:status': (p: MessageStatusPayload) => void;
  /** A message's reactions changed (sent only to users who may open the chat's inbox). */
  'message:reactions': (p: MessageReactionsPayload) => void;
  /** A poll's votes changed (as `message:reactions`; never a notification). */
  'message:poll': (p: MessagePollPayload) => void;
  /** An existing message changed (e.g. its voice note transcript arrived). */
  'message:updated': (m: Message) => void;
  /** Voice model download/install state (admins only). */
  'voice:status': (s: VoiceStatus) => void;
  'chat:updated': (c: Chat) => void;
  'chat:event': (e: ChatEvent) => void;
  /** An admin deleted the chat (sent to the chat's rooms). */
  'chat:deleted': (p: ChatDeletedPayload) => void;
  /** The inbox's phone logged out and its chats are hidden (sent to everyone who sees the inbox). */
  'chats:hidden': (p: ChatsHiddenPayload) => void;
  'note:new': (n: Note) => void;
  typing: (p: TypingPayload) => void;
  /** The customer of an open direct chat is typing (true) or stopped (false). */
  'contact:typing': (p: ContactTypingPayload) => void;
  /** Connection status of inbox 1 (the number linked before multi-inbox). */
  'wa:status': (s: WaStatus) => void;
  /** Connection status of one inbox, sent only to users who may open it. */
  'inbox:status': (p: InboxStatusPayload) => void;
  /** An inbox was added, renamed or removed, or its members changed: reload the inbox list. */
  'inboxes:changed': () => void;
  /** Nightly updates: the background service installs this version now; the page may reconnect. */
  'app:update-starting': (p: { version: string }) => void;
  /** The chats this user may open changed (an agent limited to chosen chats): reload chats. */
  'chats:access': () => void;
  /** A group was changed in EzyChat or on WhatsApp: refetch its Group info (inbox room only). */
  'group:changed': (p: GroupChangedPayload) => void;
  'tunnel:status': (s: TunnelStatus) => void;
  'session:revoked': () => void;
  /** The access gate closed (an edition turned the app off); the socket is disconnected next. */
  'access:closed': (p: { code: string }) => void;
}

export interface ClientToServerEvents {
  typing: (p: { chatJid: string }) => void;
  /** The chat this window shows while visible (null: none or hidden); its customer's typing is followed. */
  viewing: (p: { chatJid: string | null }) => void;
}
