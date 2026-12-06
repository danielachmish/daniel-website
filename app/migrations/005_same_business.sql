-- הפניה בין טבלאות חייבת להיות לשורה של אותו עסק.
-- מפתח זר רגיל ב-Postgres לא כפוף ל-RLS, כך שבלי זה אפשר היה (עם מזהה של עסק אחר) לקשר נתונים בין עסקים.
CREATE OR REPLACE FUNCTION enforce_same_business() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  i int := 0; col text; tbl text; val text; ok boolean;
  n jsonb := to_jsonb(NEW); o jsonb := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ELSE NULL END;
BEGIN
  WHILE i < TG_NARGS LOOP
    col := TG_ARGV[i]; tbl := TG_ARGV[i + 1]; i := i + 2;
    val := n ->> col;
    CONTINUE WHEN val IS NULL;
    CONTINUE WHEN o IS NOT NULL AND (o ->> col) IS NOT DISTINCT FROM val AND (o ->> 'business_id') IS NOT DISTINCT FROM (n ->> 'business_id');
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I WHERE id = $1::uuid AND business_id = $2::uuid)', tbl) INTO ok USING val, n ->> 'business_id';
    IF NOT ok THEN
      RAISE EXCEPTION 'cross-business reference %.% -> %', TG_TABLE_NAME, col, tbl USING ERRCODE = '23503';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS same_business ON appointment_items;
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON appointment_items FOR EACH ROW EXECUTE FUNCTION enforce_same_business('appointment_id', 'appointments', 'service_id', 'services', 'staff_resource_id', 'resources');
DROP TRIGGER IF EXISTS same_business ON appointments;
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON appointments FOR EACH ROW EXECUTE FUNCTION enforce_same_business('customer_id', 'customers');
DROP TRIGGER IF EXISTS same_business ON calendar_connections;
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON calendar_connections FOR EACH ROW EXECUTE FUNCTION enforce_same_business('resource_id', 'resources');
DROP TRIGGER IF EXISTS same_business ON consents;
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON consents FOR EACH ROW EXECUTE FUNCTION enforce_same_business('customer_id', 'customers');
DROP TRIGGER IF EXISTS same_business ON conversations;
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON conversations FOR EACH ROW EXECUTE FUNCTION enforce_same_business('customer_id', 'customers');
DROP TRIGGER IF EXISTS same_business ON customer_files;
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON customer_files FOR EACH ROW EXECUTE FUNCTION enforce_same_business('asset_id', 'assets', 'customer_id', 'customers');
DROP TRIGGER IF EXISTS same_business ON customers;
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON customers FOR EACH ROW EXECUTE FUNCTION enforce_same_business('merged_into', 'customers');
DROP TRIGGER IF EXISTS same_business ON data_access_grants;
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON data_access_grants FOR EACH ROW EXECUTE FUNCTION enforce_same_business('membership_id', 'memberships');
DROP TRIGGER IF EXISTS same_business ON external_events;
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON external_events FOR EACH ROW EXECUTE FUNCTION enforce_same_business('appointment_id', 'appointments');
DROP TRIGGER IF EXISTS same_business ON form_submissions;
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON form_submissions FOR EACH ROW EXECUTE FUNCTION enforce_same_business('appointment_id', 'appointments', 'customer_id', 'customers', 'form_id', 'forms');
DROP TRIGGER IF EXISTS same_business ON freed_slots;
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON freed_slots FOR EACH ROW EXECUTE FUNCTION enforce_same_business('filled_appointment_id', 'appointments', 'service_id', 'services', 'source_appointment_id', 'appointments', 'staff_resource_id', 'resources');
DROP TRIGGER IF EXISTS same_business ON messages;
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON messages FOR EACH ROW EXECUTE FUNCTION enforce_same_business('appointment_id', 'appointments', 'conversation_id', 'conversations', 'customer_id', 'customers');
DROP TRIGGER IF EXISTS same_business ON missed_calls;
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON missed_calls FOR EACH ROW EXECUTE FUNCTION enforce_same_business('converted_appointment_id', 'appointments');
DROP TRIGGER IF EXISTS same_business ON payments;
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON payments FOR EACH ROW EXECUTE FUNCTION enforce_same_business('appointment_id', 'appointments', 'customer_id', 'customers');
DROP TRIGGER IF EXISTS same_business ON resource_bookings;
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON resource_bookings FOR EACH ROW EXECUTE FUNCTION enforce_same_business('appointment_id', 'appointments', 'resource_id', 'resources');
DROP TRIGGER IF EXISTS same_business ON resources;
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON resources FOR EACH ROW EXECUTE FUNCTION enforce_same_business('membership_id', 'memberships');
DROP TRIGGER IF EXISTS same_business ON schedule_rules;
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON schedule_rules FOR EACH ROW EXECUTE FUNCTION enforce_same_business('resource_id', 'resources');
DROP TRIGGER IF EXISTS same_business ON service_performers;
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON service_performers FOR EACH ROW EXECUTE FUNCTION enforce_same_business('resource_id', 'resources', 'service_id', 'services');
DROP TRIGGER IF EXISTS same_business ON service_requirements;
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON service_requirements FOR EACH ROW EXECUTE FUNCTION enforce_same_business('resource_id', 'resources', 'service_id', 'services');
DROP TRIGGER IF EXISTS same_business ON services;
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON services FOR EACH ROW EXECUTE FUNCTION enforce_same_business('form_id', 'forms');
DROP TRIGGER IF EXISTS same_business ON slot_offers;
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON slot_offers FOR EACH ROW EXECUTE FUNCTION enforce_same_business('customer_id', 'customers', 'freed_slot_id', 'freed_slots');
DROP TRIGGER IF EXISTS same_business ON time_off;
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON time_off FOR EACH ROW EXECUTE FUNCTION enforce_same_business('resource_id', 'resources');
DROP TRIGGER IF EXISTS same_business ON waitlist_entries;
CREATE TRIGGER same_business BEFORE INSERT OR UPDATE ON waitlist_entries FOR EACH ROW EXECUTE FUNCTION enforce_same_business('customer_id', 'customers', 'service_id', 'services', 'staff_resource_id', 'resources');
