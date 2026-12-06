// גישה למסד הנתונים. כל שאילתה רצה בתוך טרנזקציה שמגדירה את העסק הנוכחי,
// ו-PostgreSQL RLS מסנן כל שורה לפי העסק. אין דרך "לשכוח" את הסינון.
import pg from 'pg';

pg.types.setTypeParser(20, (v) => Number(v)); // bigint -> number
pg.types.setTypeParser(1082, (v) => v); // date נשאר מחרוזת

declare global {
  // eslint-disable-next-line no-var
  var __beyomanPool: pg.Pool | undefined;
}

export function pool(): pg.Pool {
  if (!globalThis.__beyomanPool) {
    globalThis.__beyomanPool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10 });
  }
  return globalThis.__beyomanPool;
}

export type Q = {
  <T = any>(text: string, params?: unknown[]): Promise<T[]>;
  one<T = any>(text: string, params?: unknown[]): Promise<T | undefined>;
  client: pg.PoolClient;
};

function makeQ(client: pg.PoolClient): Q {
  const q = (async (text: string, params?: unknown[]) => (await client.query(text, params as any[])).rows) as Q;
  q.one = async (text, params) => (await client.query(text, params as any[])).rows[0];
  q.client = client;
  return q;
}

async function tx<T>(setup: (c: pg.PoolClient) => Promise<void>, fn: (q: Q) => Promise<T>): Promise<T> {
  const client = await pool().connect();
  try {
    await client.query('BEGIN');
    await setup(client);
    const r = await fn(makeQ(client));
    await client.query('COMMIT');
    return r;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** טרנזקציה בהקשר של עסק אחד. RLS מבטיח שרק שורות של העסק נראות. */
export function withBusiness<T>(businessId: string, fn: (q: Q) => Promise<T>): Promise<T> {
  if (!/^[0-9a-f-]{36}$/i.test(businessId)) throw new Error('invalid business id');
  return tx((c) => c.query("SELECT set_config('app.business_id', $1, true), set_config('app.system', '', true)", [businessId]).then(() => {}), fn);
}

/** הקשר מערכת: לתהליכי רקע, פאנל ניהול וזיהוי עסק לפי כתובת. להשתמש במשורה. */
export function withSystem<T>(fn: (q: Q) => Promise<T>): Promise<T> {
  return tx((c) => c.query("SELECT set_config('app.system', 'on', true)").then(() => {}), fn);
}

/** בלי הקשר: רק לטבלאות גלובליות (משתמשים, קודים, סשנים). */
export function withGlobal<T>(fn: (q: Q) => Promise<T>): Promise<T> {
  return tx(async () => {}, fn);
}

export async function audit(q: Q, a: { businessId: string; actorKind: 'user' | 'customer' | 'bot' | 'system' | 'support'; actorId?: string | null; action: string; entity: string; entityId?: string | null; data?: unknown }) {
  await q('INSERT INTO audit_log (business_id, actor_kind, actor_id, action, entity, entity_id, data) VALUES ($1,$2,$3,$4,$5,$6,$7)', [
    a.businessId, a.actorKind, a.actorId ?? null, a.action, a.entity, a.entityId ?? null, a.data === undefined ? null : JSON.stringify(a.data),
  ]);
}
