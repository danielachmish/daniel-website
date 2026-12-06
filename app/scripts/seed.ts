// עסק לדוגמה להדגמה ולבדיקות ידניות: "מספרת הדגמה". הכניסה: 050-0000000 (במצב פיתוח הקוד מוצג על המסך)
import './env';
import { withSystem, withBusiness, pool } from '../src/lib/db';
import { DEFAULT_SETTINGS } from '../src/server/settings';
import { getBusiness, createAppointment, setStatus } from '../src/server/booking';
import { zonedTime, addDays, todayIn } from '../src/lib/time';
import { letterIcons, storeIcons } from '../src/server/branding';

const TZ = 'Asia/Jerusalem';
const OWNER = '+972500000000';
(async () => {
  const exists = await withSystem((q) => q.one("SELECT id FROM businesses WHERE slug='demo'"));
  if (exists) { console.log('כבר קיים: /b/demo'); await pool().end(); return; }
  const user = await withSystem((q) => q.one("INSERT INTO users (phone, name) VALUES ($1,'דניאל') ON CONFLICT (phone) DO UPDATE SET name='דניאל' RETURNING id", [OWNER]));
  const settings = { ...DEFAULT_SETTINGS, closedShabbat: true, booking: { ...DEFAULT_SETTINGS.booking, minNoticeMin: 30 }, cancel: { ...DEFAULT_SETTINGS.cancel, windowHours: 12, lateFeeAgorot: 3000 } };
  const b = await withSystem((q) => q.one(`INSERT INTO businesses (slug, name, business_type, city, address, phone, about, pinned_note, waze_url, settings)
    VALUES ('demo','מספרת הדגמה','barber','תל אביב','דיזנגוף 100','+97235550000','מספרה שכונתית מאז 2012. תספורות גברים וילדים, עיצוב זקן וצבע.','ביום שישי פתוחים עד 14:00','https://waze.com/ul?q=%D7%93%D7%99%D7%96%D7%A0%D7%92%D7%95%D7%A3%20100',$1) RETURNING *`, [settings]));
  await withBusiness(b.id, async (q) => {
    const own = await q.one("INSERT INTO memberships (business_id, user_id, role, display_name, can_self_book) VALUES ($1,$2,'owner','דניאל',true) RETURNING id", [b.id, user.id]);
    const ron = await q.one("INSERT INTO memberships (business_id, role, display_name, invite_phone, invite_token, can_self_book) VALUES ($1,'staff','רון','+972500000001','demo-invite-token-ron-1',true) RETURNING id", [b.id]);
    const s1 = await q.one("INSERT INTO resources (business_id, kind, name, membership_id, sort, color) VALUES ($1,'staff','דניאל',$2,0,'#5FD3C4') RETURNING id", [b.id, own.id]);
    const s2 = await q.one("INSERT INTO resources (business_id, kind, name, membership_id, sort, color) VALUES ($1,'staff','רון',$2,1,'#FFB067') RETURNING id", [b.id, ron.id]);
    for (const wd of [0, 1, 2, 3, 4]) await q('INSERT INTO schedule_rules (business_id, weekday, start_min, end_min) VALUES ($1,$2,540,1200)', [b.id, wd]);
    await q('INSERT INTO schedule_rules (business_id, weekday, start_min, end_min) VALUES ($1,5,480,840)', [b.id]);
    const svcs: any[] = [];
    for (const [i, [name, min, price, color, dep]] of ([['תספורת גבר', 30, 80, '#5FD3C4', 0], ['תספורת + זקן', 45, 110, '#4E9BFF', 0], ['עיצוב זקן', 15, 40, '#7AE1C9', 0], ['תספורת ילד', 20, 60, '#FFB067', 0], ['צבע לגבר', 60, 200, '#FF7A70', 50]] as const).entries()) {
      const s = await q.one('INSERT INTO services (business_id, name, duration_min, price_agorot, deposit_agorot, color, sort) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id', [b.id, name, min, price * 100, dep * 100, color, i]);
      for (const r of [s1, s2]) await q('INSERT INTO service_performers (business_id, service_id, resource_id) VALUES ($1,$2,$3)', [b.id, s.id, r.id]);
      svcs.push(s);
    }
    await q("INSERT INTO branding (business_id, short_name, primary_color) VALUES ($1,'הדגמה','#5FD3C4')", [b.id]);
    await storeIcons(q, b.id, await letterIcons('מספרת הדגמה', '#5FD3C4'));
    await q('INSERT INTO bot_settings (business_id) VALUES ($1)', [b.id]);
    await q("INSERT INTO subscriptions (business_id, plan, status, trial_ends_at) VALUES ($1,'pilot','trial', now() + interval '6 months')", [b.id]);
    await q("INSERT INTO knowledge_items (business_id, question, answer) VALUES ($1,'יש חניה?','יש חניון ציבורי ברחוב פרישמן, 2 דקות הליכה.'), ($1,'אפשר לשלם באשראי?','כן: אשראי, ביט ומזומן.')", [b.id]);
    const names = ['יוסי כהן', 'מיכל לוי', 'אבי מזרחי', 'נועה פרץ', 'עומר ביטון', 'שירה אזולאי', 'דני אברהם', 'רותם פרידמן', 'איתי שלום', 'ליאור דהן', 'אחמד חורי', 'Olga Petrova'];
    const custs: any[] = [];
    for (const [i, n] of names.entries()) custs.push(await q.one("INSERT INTO customers (business_id, name, phone, lang, marketing_consent) VALUES ($1,$2,$3,$4,$5) RETURNING id", [b.id, n, '+97252' + String(1000001 + i).slice(-7), n.startsWith('אחמד') ? 'ar' : n.startsWith('Olga') ? 'ru' : 'he', i % 2 === 0]));
    const biz = await getBusiness(q, b.id);
    const today = todayIn(TZ);
    const mk = async (ci: number, day: number, hh: number, mm: number, si: number, staff: any, status?: string) => {
      try {
        const a = await createAppointment(q, biz, { kind: 'system' }, { customerId: custs[ci].id, serviceIds: [svcs[si].id], staffId: staff.id, start: zonedTime(addDays(today, day), hh * 60 + mm, TZ), source: (['bot', 'page', 'staff'] as const)[ci % 3], notify: false, staffOverride: true, skipDeposit: true });
        if (status === 'completed') { await q("UPDATE appointments SET status='completed', payment_status='paid' WHERE id=$1", [a.id]); await q("INSERT INTO payments (business_id, appointment_id, customer_id, amount_agorot, method, created_at) VALUES ($1,$2,$3,$4,'cash',$5)", [b.id, a.id, custs[ci].id, a.price_agorot, a.starts_at]); }
        else if (status) await setStatus(q, biz, { kind: 'system' }, a.id, status as any);
      } catch { /* חופף: מדלגים */ }
    };
    for (let d = -20; d < 0; d++) for (let k = 0; k < 4; k++) await mk((d * 7 + k * 3 + 100) % 12, d, 10 + k * 2, 0, k % 5, k % 2 ? s2 : s1, (d + k) % 9 === 0 ? 'no_show' : 'completed');
    await mk(0, 0, 10, 0, 0, s1, 'confirmed'); await mk(1, 0, 11, 0, 1, s1); await mk(2, 0, 13, 30, 2, s2, 'confirmed'); await mk(3, 0, 16, 0, 3, s1); await mk(4, 0, 18, 0, 0, s2);
    await mk(5, 1, 9, 30, 0, s1); await mk(6, 1, 12, 0, 4, s2); await mk(7, 2, 17, 0, 1, s1); await mk(8, 3, 10, 0, 0, s2);
    const cv = await q.one("INSERT INTO conversations (business_id, customer_id, peer_phone, needs_attention, attention_reason, mode, last_message_at) VALUES ($1,$2,$3,true,'שאלה רפואית','human',now()) RETURNING id", [b.id, custs[9].id, '+972521000010']);
    await q("INSERT INTO messages (business_id, conversation_id, customer_id, direction, author, channel, body, status) VALUES ($1,$2,$3,'in','customer','whatsapp','היי, יש לי גירוי בקרקפת, זה בסדר להגיע מחר?','received'), ($1,$2,$3,'out','bot','whatsapp','זו שאלה שכדאי שבעל העסק יענה עליה אישית. העברתי אליו, הוא יחזור אליך בהקדם 🙏','sent')", [b.id, cv.id, custs[9].id]);
    await q("INSERT INTO missed_calls (business_id, caller_phone, whatsapp_sent, called_at) VALUES ($1,'+972549998877',true, now() - interval '2 hours')", [b.id]);
    await q("INSERT INTO waitlist_entries (business_id, customer_id, service_id, day) VALUES ($1,$2,$3,$4)", [b.id, custs[10].id, svcs[0].id, addDays(today, 1)]);
  });
  console.log('נוצר: http://localhost:3000/b/demo · כניסה לבעלים: 050-0000000');
  await pool().end();
})().catch((e) => { console.error(e); process.exit(1); });
