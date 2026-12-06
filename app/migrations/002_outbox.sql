ALTER TABLE messages ADD COLUMN send_after timestamptz NOT NULL DEFAULT now();
ALTER TABLE messages ADD COLUMN attempts int NOT NULL DEFAULT 0;
ALTER TABLE messages ADD COLUMN appointment_id uuid REFERENCES appointments(id) ON DELETE SET NULL;
ALTER TABLE messages ADD COLUMN kind text;
ALTER TABLE messages ADD COLUMN lang text NOT NULL DEFAULT 'he';
CREATE INDEX messages_outbox ON messages (send_after) WHERE status = 'queued';
ALTER TABLE appointments ADD COLUMN reminders_sent int[] NOT NULL DEFAULT '{}';
ALTER TABLE appointments ADD COLUMN attention text;
