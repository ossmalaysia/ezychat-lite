-- Google Contacts sync (docs/google-contacts.md). A system sync, never an AI tool. The Google sign-in
-- lives in encrypted settings; these tables hold what EzyChat read from Google and which customer is
-- linked to which Google contact. Everything here is deleted when the admin disconnects Google
-- (Google Workspace AI Tools Addendum §2(d)). Chat keys carry no foreign key (chats/merge.ts moves them).

-- The Google contacts last read (only the fields the sync uses), so a chat that starts later still
-- finds its contact without reading every contact again. `phones`: JSON array of digits (E.164).
CREATE TABLE google_contacts (
  resource_name TEXT PRIMARY KEY,
  etag TEXT,
  name TEXT,
  company TEXT,
  email TEXT,
  address TEXT,
  phones TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL
);

-- One direct chat ↔ one Google contact. `filled`: JSON {field: value} of the Customer details values
-- that came from Google (cleared again on disconnect when nobody changed them). `gone`: the contact was
-- deleted in Google (EzyChat keeps its details; the link stays only for the disconnect clean-up).
CREATE TABLE google_contact_links (
  chat_jid TEXT PRIMARY KEY,
  resource_name TEXT NOT NULL,
  filled TEXT NOT NULL DEFAULT '{}',
  created_by_ezychat INTEGER NOT NULL DEFAULT 0,
  gone INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_google_contact_links_resource ON google_contact_links(resource_name);
