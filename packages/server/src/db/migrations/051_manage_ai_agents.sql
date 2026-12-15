-- "Can manage AI agents" (docs/manage-ai-agents.md): a team member with this tick manages the AI agents of
-- the inboxes they may open, never another inbox's agent. Off for everyone; only admins set it. It means
-- nothing for an admin, the AI user or a member limited to chosen chats (the app clears it there).
ALTER TABLE users ADD COLUMN can_manage_ai INTEGER NOT NULL DEFAULT 0 CHECK (can_manage_ai IN (0, 1));
