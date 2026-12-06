// מריץ מיגרציות לפי הסדר, כמשתמש בעל הסכמה, ונותן הרשאות לתפקיד האפליקציה (שכפוף ל-RLS)
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import './env';

const adminUrl = process.env.DATABASE_ADMIN_URL!;
const appRole = process.env.DB_APP_ROLE || 'beyoman_app';

async function main() {
  const c = new pg.Client({ connectionString: adminUrl });
  await c.connect();
  await c.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  const done = new Set((await c.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
  const dir = join(import.meta.dirname, '..', 'migrations');
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    if (done.has(f)) continue;
    process.stdout.write(`migrating ${f}... `);
    await c.query('BEGIN');
    try {
      await c.query(readFileSync(join(dir, f), 'utf8'));
      await c.query('INSERT INTO schema_migrations(name) VALUES ($1)', [f]);
      await c.query('COMMIT');
      console.log('ok');
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    }
  }
  await c.query(`GRANT USAGE ON SCHEMA public TO ${appRole}`);
  await c.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${appRole}`);
  await c.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${appRole}`);
  await c.query(`REVOKE UPDATE, DELETE ON audit_log FROM ${appRole}`);
  await c.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
