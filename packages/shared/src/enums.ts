import { z } from 'zod';

export const Role = z.enum(['admin', 'agent']);
export type Role = z.infer<typeof Role>;

export const ChatType = z.enum(['dm', 'group']);
export type ChatType = z.infer<typeof ChatType>;

export const ChatStatus = z.enum(['open', 'resolved']);
export type ChatStatus = z.infer<typeof ChatStatus>;

export const MessageType = z.enum([
  'text',
  'image',
  'video',
  'audio',
  'document',
  'sticker',
  'contact',
  /** A WhatsApp poll: the text is the question; answers and votes are kept beside it (`Message.poll`). */
  'poll',
  /** A one-time code WhatsApp shows on the main phone only: no text, never a message to answer. */
  'hidden_code',
  'system',
]);
export type MessageType = z.infer<typeof MessageType>;

/** The chat list preview of a `hidden_code` message (the web app shows it in the reader's language). */
export const HIDDEN_CODE_PREVIEW = 'Open WhatsApp on your phone to see this code';

export const MessageStatus = z.enum(['pending', 'sent', 'delivered', 'read', 'failed']);
export type MessageStatus = z.infer<typeof MessageStatus>;

export const MediaStatus = z.enum(['none', 'ok', 'failed', 'pending']);
export type MediaStatus = z.infer<typeof MediaStatus>;

/**
 * Voice note transcription of an inbound audio message: `pending` while queued or running, `ok`
 * with a transcript, otherwise why there is none (too long or large, a format the engine cannot
 * read, skipped by the per-chat limit or an engine that is not ready, or failed).
 */
export const TranscriptStatus = z.enum([
  'pending',
  'ok',
  'failed',
  'too_long',
  'unsupported',
  'skipped',
]);
export type TranscriptStatus = z.infer<typeof TranscriptStatus>;

export const WaState = z.enum([
  'disconnected',
  'connecting',
  'qr',
  'open',
  'logged_out',
  'replaced',
  'blocked',
]);
export type WaState = z.infer<typeof WaState>;

export const TunnelMode = z.enum(['off', 'quick', 'named']);
export type TunnelMode = z.infer<typeof TunnelMode>;

export const TunnelState = z.enum(['stopped', 'starting', 'running', 'error']);
export type TunnelState = z.infer<typeof TunnelState>;

/** `ai_tool_used`: the AI looked something up with an extension tool (payload `AiToolUsedPayload`). */
export const ChatEventType = z.enum([
  'assigned',
  'unassigned',
  'resolved',
  'reopened',
  'ai_tool_used',
]);
export type ChatEventType = z.infer<typeof ChatEventType>;
