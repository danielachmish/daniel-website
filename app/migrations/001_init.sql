-- ביומן: סכמה ראשונית (פיילוט)
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ===== גלובלי (ללא RLS) =====
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone text NOT NULL UNIQUE,
  name text,
  email text,
  is_platform_admin boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE otp_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone text NOT NULL,
  code_hash text NOT NULL,
  attempts int NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON otp_codes (phone, created_at DESC);

CREATE TABLE login_locks (
  phone text PRIMARY KEY,
  failures int NOT NULL DEFAULT 0,
  locked_until timestamptz
);

CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('user','customer')),
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  phone text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE businesses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  business_type text NOT NULL DEFAULT 'other',
  timezone text NOT NULL DEFAULT 'Asia/Jerusalem',
  city text,
  address text,
  phone text,
  whatsapp_phone text,
  whatsapp_status text NOT NULL DEFAULT 'shared' CHECK (whatsapp_status IN ('shared','pending','connected')),
  about text,
  pinned_note text,
  instagram text,
  waze_url text,
  photos text[] NOT NULL DEFAULT '{}',
  settings jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  purge_after timestamptz
);

-- ===== לכל עסק (RLS) =====
CREATE TABLE memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  user_id uuid REFERENCES users(id),
  role text NOT NULL CHECK (role IN ('owner','manager','reception','staff')),
  display_name text NOT NULL,
  can_self_book boolean NOT NULL DEFAULT false,
  invite_phone text,
  invite_token text UNIQUE,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ON memberships (business_id, user_id) WHERE user_id IS NOT NULL;

CREATE TABLE branding (
  business_id uuid PRIMARY KEY REFERENCES businesses(id),
  short_name text NOT NULL CHECK (char_length(short_name) <= 12),
  logo_path text,
  icon_version int NOT NULL DEFAULT 1,
  primary_color text NOT NULL DEFAULT '#5EC8B8',
  primary_auto boolean NOT NULL DEFAULT true,
  theme text NOT NULL DEFAULT 'dark' CHECK (theme IN ('dark','light'))
);

CREATE TABLE resources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  kind text NOT NULL CHECK (kind IN ('staff','room','equipment')),
  name text NOT NULL,
  membership_id uuid REFERENCES memberships(id),
  quantity int NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 100),
  color text,
  sort int NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true
);

-- שעות פעילות: resource_id NULL = שעות העסק
CREATE TABLE schedule_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  resource_id uuid REFERENCES resources(id) ON DELETE CASCADE,
  weekday int NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_min int NOT NULL CHECK (start_min BETWEEN 0 AND 1440),
  end_min int NOT NULL CHECK (end_min BETWEEN 0 AND 1440),
  CHECK (end_min > start_min)
);

-- חופשות, הפסקות וחסימות זמן
CREATE TABLE time_off (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  resource_id uuid REFERENCES resources(id) ON DELETE CASCADE,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  reason text,
  source text NOT NULL DEFAULT 'manual',
  external_id text,
  CHECK (ends_at > starts_at)
);

CREATE TABLE forms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  name text NOT NULL,
  is_health boolean NOT NULL DEFAULT false,
  fields jsonb NOT NULL DEFAULT '[]'
);

CREATE TABLE services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  name text NOT NULL,
  category text,
  description text,
  duration_min int NOT NULL CHECK (duration_min BETWEEN 5 AND 720),
  buffer_before_min int NOT NULL DEFAULT 0,
  buffer_after_min int NOT NULL DEFAULT 0,
  price_agorot int NOT NULL DEFAULT 0,
  price_type text NOT NULL DEFAULT 'fixed' CHECK (price_type IN ('fixed','from','range')),
  price_max_agorot int,
  deposit_agorot int NOT NULL DEFAULT 0,
  color text,
  form_id uuid REFERENCES forms(id),
  visible boolean NOT NULL DEFAULT true,
  addon_ids uuid[] NOT NULL DEFAULT '{}',
  sort int NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true
);

-- מי מבצע (משאבי צוות), עם מחיר/משך שונים
CREATE TABLE service_performers (
  business_id uuid NOT NULL REFERENCES businesses(id),
  service_id uuid NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  resource_id uuid NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  duration_min int,
  price_agorot int,
  PRIMARY KEY (service_id, resource_id)
);

-- משאבים נוספים שהשירות צריך (חדר/מכשיר)
CREATE TABLE service_requirements (
  business_id uuid NOT NULL REFERENCES businesses(id),
  service_id uuid NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  resource_id uuid NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  PRIMARY KEY (service_id, resource_id)
);

CREATE TABLE customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  name text NOT NULL,
  phone text NOT NULL,
  email text,
  lang text NOT NULL DEFAULT 'he' CHECK (lang IN ('he','ar','en','ru')),
  notes_internal text,
  tags text[] NOT NULL DEFAULT '{}',
  no_show_count int NOT NULL DEFAULT 0,
  flag text CHECK (flag IN ('require_deposit','blocked')),
  marketing_consent boolean NOT NULL DEFAULT false,
  merged_into uuid REFERENCES customers(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
CREATE UNIQUE INDEX customers_phone_uq ON customers (business_id, phone) WHERE deleted_at IS NULL AND merged_into IS NULL;

CREATE TABLE customer_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  customer_id uuid NOT NULL REFERENCES customers(id),
  name text NOT NULL,
  path text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  customer_id uuid NOT NULL REFERENCES customers(id),
  kind text NOT NULL CHECK (kind IN ('marketing','cancellation_policy','service_messages')),
  granted boolean NOT NULL,
  channel text NOT NULL,
  text_shown text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE appointments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  customer_id uuid NOT NULL REFERENCES customers(id),
  status text NOT NULL CHECK (status IN ('pending_approval','pending_deposit','booked','confirmed','arrived','completed','cancelled','no_show')),
  payment_status text NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid','partial','paid','refunded')),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  price_agorot int NOT NULL DEFAULT 0,
  deposit_agorot int NOT NULL DEFAULT 0,
  hold_expires_at timestamptz,
  source text NOT NULL DEFAULT 'staff' CHECK (source IN ('page','bot','staff','import','fill')),
  notes text,
  cancelled_by text CHECK (cancelled_by IN ('customer','business','system')),
  cancel_reason text,
  confirmed_at timestamptz,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON appointments (business_id, starts_at);
CREATE INDEX ON appointments (business_id, customer_id);

CREATE TABLE appointment_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  appointment_id uuid NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
  service_id uuid NOT NULL REFERENCES services(id),
  staff_resource_id uuid REFERENCES resources(id),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  price_agorot int NOT NULL DEFAULT 0
);

-- הלב של מניעת הזמנה כפולה: אילוץ במסד
CREATE TABLE resource_bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  appointment_id uuid NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
  resource_id uuid NOT NULL REFERENCES resources(id),
  unit_no int NOT NULL DEFAULT 1,
  during tstzrange NOT NULL,
  active boolean NOT NULL DEFAULT true,
  CONSTRAINT no_double_booking EXCLUDE USING gist (resource_id WITH =, unit_no WITH =, during WITH &&) WHERE (active)
);
CREATE INDEX ON resource_bookings USING gist (business_id, during);

CREATE TABLE payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  appointment_id uuid REFERENCES appointments(id),
  customer_id uuid NOT NULL REFERENCES customers(id),
  amount_agorot int NOT NULL,
  method text NOT NULL CHECK (method IN ('cash','card_link','bit','transfer','deposit','other')),
  kind text NOT NULL DEFAULT 'payment' CHECK (kind IN ('payment','deposit','refund')),
  status text NOT NULL DEFAULT 'succeeded' CHECK (status IN ('pending','succeeded','failed')),
  provider_ref text,
  pay_url text,
  invoice_url text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE form_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  customer_id uuid NOT NULL REFERENCES customers(id),
  form_id uuid NOT NULL REFERENCES forms(id),
  appointment_id uuid REFERENCES appointments(id),
  answers_enc text NOT NULL,
  accepted_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE data_access_grants (
  business_id uuid NOT NULL REFERENCES businesses(id),
  membership_id uuid NOT NULL REFERENCES memberships(id),
  PRIMARY KEY (business_id, membership_id)
);

CREATE TABLE waitlist_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  customer_id uuid NOT NULL REFERENCES customers(id),
  service_id uuid NOT NULL REFERENCES services(id),
  staff_resource_id uuid REFERENCES resources(id),
  day date NOT NULL,
  from_min int NOT NULL DEFAULT 0,
  to_min int NOT NULL DEFAULT 1440,
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','offered','booked','removed')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE freed_slots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  source_appointment_id uuid REFERENCES appointments(id),
  service_id uuid REFERENCES services(id),
  staff_resource_id uuid REFERENCES resources(id),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  mode text NOT NULL DEFAULT 'sequential' CHECK (mode IN ('sequential','broadcast')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','filled','expired','cancelled')),
  filled_appointment_id uuid REFERENCES appointments(id),
  value_agorot int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE slot_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  freed_slot_id uuid NOT NULL REFERENCES freed_slots(id),
  customer_id uuid NOT NULL REFERENCES customers(id),
  reason text NOT NULL CHECK (reason IN ('waitlist','earlier','regular')),
  rank int NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','accepted','declined','expired','cancelled')),
  token text NOT NULL UNIQUE,
  sent_at timestamptz,
  expires_at timestamptz,
  responded_at timestamptz
);
CREATE UNIQUE INDEX one_accept_per_slot ON slot_offers (freed_slot_id) WHERE status = 'accepted';

CREATE TABLE conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  customer_id uuid REFERENCES customers(id),
  channel text NOT NULL DEFAULT 'whatsapp' CHECK (channel IN ('whatsapp','sms')),
  peer_phone text NOT NULL,
  mode text NOT NULL DEFAULT 'bot' CHECK (mode IN ('bot','human')),
  needs_attention boolean NOT NULL DEFAULT false,
  attention_reason text,
  last_inbound_at timestamptz,
  last_message_at timestamptz NOT NULL DEFAULT now(),
  state jsonb NOT NULL DEFAULT '{}'
);
CREATE UNIQUE INDEX ON conversations (business_id, peer_phone, channel);

CREATE TABLE messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  conversation_id uuid REFERENCES conversations(id),
  customer_id uuid REFERENCES customers(id),
  direction text NOT NULL CHECK (direction IN ('in','out')),
  author text NOT NULL CHECK (author IN ('customer','bot','staff','system')),
  channel text NOT NULL CHECK (channel IN ('whatsapp','sms','email')),
  to_phone text,
  template text,
  body text NOT NULL,
  buttons jsonb,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','delivered','read','failed','received')),
  provider_id text,
  cost_micro_usd int NOT NULL DEFAULT 0,
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON messages (business_id, created_at DESC);

CREATE TABLE missed_calls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  caller_phone text NOT NULL,
  called_at timestamptz NOT NULL DEFAULT now(),
  whatsapp_sent boolean NOT NULL DEFAULT false,
  converted_appointment_id uuid REFERENCES appointments(id)
);

CREATE TABLE bot_settings (
  business_id uuid PRIMARY KEY REFERENCES businesses(id),
  enabled boolean NOT NULL DEFAULT true,
  can_book boolean NOT NULL DEFAULT true,
  can_reschedule boolean NOT NULL DEFAULT true,
  can_cancel boolean NOT NULL DEFAULT true,
  missed_call_message boolean NOT NULL DEFAULT true,
  monthly_cap_micro_usd int NOT NULL DEFAULT 5000000,
  used_micro_usd int NOT NULL DEFAULT 0,
  usage_month text NOT NULL DEFAULT to_char(now(),'YYYY-MM')
);

CREATE TABLE knowledge_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  question text NOT NULL,
  answer text NOT NULL
);

CREATE TABLE calendar_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  resource_id uuid NOT NULL REFERENCES resources(id),
  provider text NOT NULL DEFAULT 'google',
  calendar_id text NOT NULL,
  tokens_enc text NOT NULL,
  sync_token text,
  last_synced_at timestamptz
);

CREATE TABLE external_events (
  business_id uuid NOT NULL REFERENCES businesses(id),
  appointment_id uuid NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
  provider text NOT NULL,
  external_id text NOT NULL,
  PRIMARY KEY (appointment_id, provider)
);

CREATE TABLE subscriptions (
  business_id uuid PRIMARY KEY REFERENCES businesses(id),
  plan text NOT NULL DEFAULT 'pilot',
  status text NOT NULL DEFAULT 'trial' CHECK (status IN ('trial','active','past_due','cancelled')),
  trial_ends_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE support_access_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id),
  granted_by uuid NOT NULL REFERENCES users(id),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_log (
  id bigserial PRIMARY KEY,
  business_id uuid NOT NULL REFERENCES businesses(id),
  actor_kind text NOT NULL CHECK (actor_kind IN ('user','customer','bot','system','support')),
  actor_id text,
  action text NOT NULL,
  entity text NOT NULL,
  entity_id text,
  data jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON audit_log (business_id, created_at DESC);

CREATE TABLE usage_costs (
  business_id uuid NOT NULL REFERENCES businesses(id),
  month text NOT NULL,
  kind text NOT NULL,
  units int NOT NULL DEFAULT 0,
  cost_micro_usd bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (business_id, month, kind)
);

-- ===== RLS: הפרדה בין עסקים =====
CREATE OR REPLACE FUNCTION app_business() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('app.business_id', true), '')::uuid $$;
CREATE OR REPLACE FUNCTION app_system() RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT coalesce(current_setting('app.system', true), '') = 'on' $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['memberships','branding','resources','schedule_rules','time_off','forms','services',
    'service_performers','service_requirements','customers','customer_files','consents','appointments','appointment_items',
    'resource_bookings','payments','form_submissions','data_access_grants','waitlist_entries','freed_slots','slot_offers',
    'conversations','messages','missed_calls','bot_settings','knowledge_items','calendar_connections','external_events',
    'subscriptions','support_access_grants','audit_log','usage_costs']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING (app_system() OR business_id = app_business()) WITH CHECK (app_system() OR business_id = app_business())', t);
  END LOOP;
END $$;

-- עסקים: רואים רק את העסק הנוכחי (או מצב מערכת)
ALTER TABLE businesses ENABLE ROW LEVEL SECURITY;
ALTER TABLE businesses FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON businesses USING (app_system() OR id = app_business()) WITH CHECK (app_system() OR id = app_business());

-- יומן השינויים: רק הוספה
CREATE OR REPLACE FUNCTION audit_immutable() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN RAISE EXCEPTION 'audit_log is append-only'; END $$;
CREATE TRIGGER audit_no_update BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION audit_immutable();
