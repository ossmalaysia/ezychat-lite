-- WhatsApp contact cards (message type 'contact'): a shared contact is stored as text, one block per contact (the
-- name, then one phone number per line, a blank line between contacts; packages/wa/src/baileys/contact-card.ts) and
-- the inbox shows it as a card. `messages.type` has a CHECK that SQLite cannot change in place, so the table is
-- rebuilt with the same columns in the same order, the same rows and the same indexes. No table references messages
-- and no trigger or view reads it, so nothing else changes.
CREATE TABLE messages_new (
  id TEXT PRIMARY KEY,
  chat_jid TEXT NOT NULL,
  sender_jid TEXT,
  sender_name TEXT,
  from_me INTEGER NOT NULL DEFAULT 0,
  sent_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  type TEXT NOT NULL CHECK (type IN ('text', 'image', 'video', 'audio', 'document', 'sticker', 'contact', 'system')),
  body TEXT,
  media_path TEXT,
  media_mime TEXT,
  media_name TEXT,
  media_status TEXT NOT NULL DEFAULT 'none' CHECK (media_status IN ('none', 'ok', 'failed', 'pending')),
  quoted_id TEXT,
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('pending', 'sent', 'delivered', 'read', 'failed')),
  error TEXT,
  timestamp INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  client_id TEXT,
  wa_remote_jid TEXT,
  transcript TEXT,
  transcript_lang TEXT,
  transcript_status TEXT
    CHECK (transcript_status IS NULL OR transcript_status IN ('pending', 'ok', 'failed', 'too_long', 'unsupported', 'skipped')),
  voice_note INTEGER NOT NULL DEFAULT 0 CHECK (voice_note IN (0, 1)),
  mentioned_jids TEXT,
  sent_via_token_id INTEGER,
  template_name TEXT,
  template_language TEXT,
  template_params TEXT,
  edited_at INTEGER,
  deleted_at INTEGER,
  deleted_by TEXT CHECK (deleted_by IS NULL OR deleted_by IN ('sender', 'group_admin', 'team', 'phone')),
  deleted_by_user_id INTEGER,
  hidden_at INTEGER,
  hidden_by_user_id INTEGER,
  scheduled_task_id INTEGER,
  forwarding_score INTEGER,
  media_size INTEGER,
  media_width INTEGER,
  media_height INTEGER,
  media_has_thumb INTEGER NOT NULL DEFAULT 0
);
INSERT INTO messages_new (id, chat_jid, sender_jid, sender_name, from_me, sent_by_user_id, type, body, media_path,
  media_mime, media_name, media_status, quoted_id, status, error, timestamp, created_at, client_id, wa_remote_jid,
  transcript, transcript_lang, transcript_status, voice_note, mentioned_jids, sent_via_token_id, template_name,
  template_language, template_params, edited_at, deleted_at, deleted_by, deleted_by_user_id, hidden_at,
  hidden_by_user_id, scheduled_task_id, forwarding_score, media_size, media_width, media_height, media_has_thumb)
  SELECT id, chat_jid, sender_jid, sender_name, from_me, sent_by_user_id, type, body, media_path, media_mime,
  media_name, media_status, quoted_id, status, error, timestamp, created_at, client_id, wa_remote_jid, transcript,
  transcript_lang, transcript_status, voice_note, mentioned_jids, sent_via_token_id, template_name, template_language,
  template_params, edited_at, deleted_at, deleted_by, deleted_by_user_id, hidden_at, hidden_by_user_id,
  scheduled_task_id, forwarding_score, media_size, media_width, media_height, media_has_thumb FROM messages;
DROP TABLE messages;
ALTER TABLE messages_new RENAME TO messages;
CREATE INDEX idx_messages_chat_ts ON messages(chat_jid, timestamp, id);
CREATE UNIQUE INDEX idx_messages_client_id ON messages(client_id) WHERE client_id IS NOT NULL;
CREATE INDEX idx_messages_status ON messages(status) WHERE status = 'pending';
CREATE INDEX idx_messages_ts ON messages(timestamp);
