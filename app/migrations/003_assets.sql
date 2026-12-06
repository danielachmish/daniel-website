-- קבצים (לוגו, אייקונים, תמונות, קבצי לקוח) נשמרים במסד: עובד בכל אחסון, כולל Vercel
CREATE TABLE assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  kind text NOT NULL,
  mime text NOT NULL,
  data bytea NOT NULL,
  is_public boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON assets (business_id, kind);
ALTER TABLE assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE assets FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON assets USING (app_system() OR business_id = app_business()) WITH CHECK (app_system() OR business_id = app_business());
ALTER TABLE branding ADD COLUMN icons jsonb NOT NULL DEFAULT '{}';
ALTER TABLE branding ADD COLUMN bg_color text NOT NULL DEFAULT '#0B0B0C';
ALTER TABLE customer_files ADD COLUMN asset_id uuid REFERENCES assets(id);
ALTER TABLE customer_files ALTER COLUMN path DROP NOT NULL;
-- שינויים אחרונים (לרענון בין מכשירים)
CREATE INDEX ON appointments (business_id, updated_at DESC);
