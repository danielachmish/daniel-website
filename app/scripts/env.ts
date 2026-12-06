import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
for (const f of ['.env.local', '.env']) {
  const p = join(import.meta.dirname, '..', f);
  if (!existsSync(p)) continue;
  for (const line of readFileSync(p, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^"|"$/g, '');
  }
}
