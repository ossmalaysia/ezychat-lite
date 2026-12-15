-- "Reads every message" groups drop no message (docs/ai-group-listen.md): every live member message of
-- a listening group waits here until one agent turn handled it (answer, no_reply or a hand-over).
-- `sender_key`: the resolved sender, one turn per sender; `received_at`: when the app received it
-- (quiet window, maximum wait); `attempts` / `retry_at`: failed turns and when the next try is due.
CREATE TABLE ai_group_listen_queue (
  message_id TEXT PRIMARY KEY,
  chat_jid TEXT NOT NULL,
  sender_key TEXT NOT NULL,
  timestamp INTEGER NOT NULL,
  received_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  retry_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX ai_group_listen_queue_chat ON ai_group_listen_queue (chat_jid, timestamp, message_id);
