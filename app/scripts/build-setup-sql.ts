// בונה קובץ SQL אחד להתקנה ראשונה במסד מנוהל (Supabase / Neon) דרך ה-SQL Editor, בלי טרמינל.
// הרצה: npx tsx scripts/build-setup-sql.ts  →  deploy/setup.sql
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = join(import.meta.dirname, '..', 'migrations');
const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
const rnd = (n: number) => `(${Array.from({ length: n }, () => "replace(gen_random_uuid()::text,'-','')").join(' || ')})`;

const out = `-- ביומן: התקנה ראשונה. מדביקים את כל הקובץ ב-SQL Editor ולוחצים Run, פעם אחת.
-- בסוף מופיעה טבלה עם 4 ערכים להעתקה למשתני הסביבה ב-Vercel. לא לשתף אותם עם אף אחד.
-- נוצר אוטומטית מ-migrations/ ע"י scripts/build-setup-sql.ts. לא לערוך ידנית.

DO $chk$ BEGIN
  IF to_regclass('public.businesses') IS NOT NULL THEN RAISE EXCEPTION 'ביומן כבר מותקן במסד הזה. אין צורך להריץ שוב.'; END IF;
END $chk$;

CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());

${files.map((f) => `-- ===== ${f} =====\n${readFileSync(join(dir, f), 'utf8')}\nINSERT INTO schema_migrations(name) VALUES ('${f}');\n`).join('\n')}

-- ===== תפקיד האפליקציה: כפוף ל-RLS, בלי הרשאה לעקוף אותו =====
CREATE TEMP TABLE _beyoman_out (k text, v text);
DO $role$
DECLARE pw text := ${rnd(2)};
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'beyoman_app') THEN
    EXECUTE format('ALTER ROLE beyoman_app LOGIN PASSWORD %L NOBYPASSRLS', pw);
  ELSE
    EXECUTE format('CREATE ROLE beyoman_app LOGIN PASSWORD %L NOBYPASSRLS', pw);
  END IF;
  INSERT INTO _beyoman_out VALUES ('1. סיסמת מסד הנתונים (beyoman_app)', pw);
END $role$;

GRANT USAGE ON SCHEMA public TO beyoman_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO beyoman_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO beyoman_app;
REVOKE UPDATE, DELETE ON audit_log FROM beyoman_app;

-- ===== Supabase: סוגרים את הגישה הישירה לטבלאות מהדפדפן (Data API). ב-Neon אין תפקידים כאלה וזה מדולג =====
DO $sb$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM %I', r);
    END IF;
  END LOOP;
END $sb$;

-- ===== מפתחות סודיים לאפליקציה =====
INSERT INTO _beyoman_out VALUES
  ('2. APP_SECRET', ${rnd(2)}),
  ('3. DATA_ENCRYPTION_KEY', encode(decode(${rnd(2)}, 'hex'), 'base64')),
  ('4. CRON_SECRET', ${rnd(1)});

SELECT k AS "מה", v AS "ערך להעתקה" FROM _beyoman_out ORDER BY k;
`;
writeFileSync(join(import.meta.dirname, '..', 'deploy', 'setup.sql'), out);
console.log('deploy/setup.sql', out.length, 'bytes,', files.length, 'migrations');
