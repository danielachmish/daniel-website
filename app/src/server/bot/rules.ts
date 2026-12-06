// מנהל שיחה מבוסס כללים: עובד בלי מודל, וגם משמש כגיבוי כשמגיעים לתקרת העלות.
import { parse, matchServices, extractName, norm, type Parsed } from './nlu';
import * as T from './tools';
import { todayIn } from '@/lib/time';
import { shekel } from '@/lib/money';

type Btn = { id: string; title: string };
export type Reply = { text: string; buttons?: Btn[]; handoff?: boolean };
export type State = {
  stage?: 'choose_service' | 'choose_slot' | 'ask_name' | 'confirm_cancel' | 'choose_appt' | 'reschedule_slot' | null;
  intent?: 'book' | 'cancel' | 'reschedule' | null;
  serviceId?: string; offered?: { start: string; label: string }[]; pendingStart?: string; apptId?: string; appts?: { id: string; label: string }[];
  date?: string | null; dayPart?: string | null; fails?: number; nameAsks?: number;
};

const L = {
  hi: { he: 'היי! כאן העוזר של {biz} 👋 אפשר לקבוע, להזיז או לבטל תור. מה תרצה/י?', ar: 'مرحباً! هنا المساعد الآلي لـ{biz} 👋 يمكنني حجز موعد أو تغييره أو إلغاؤه. كيف أساعدك؟', en: "Hi! I'm {biz}'s assistant 👋 I can book, move or cancel appointments. How can I help?", ru: 'Здравствуйте! Я помощник {biz} 👋 Могу записать, перенести или отменить запись. Чем помочь?' },
  whichService: { he: 'לאיזה שירות?', ar: 'لأي خدمة؟', en: 'Which service?', ru: 'Какая услуга?' },
  offer: { he: 'יש מקום ב:\n{list}\nאיזו שעה מתאימה?', ar: 'يوجد مكان في:\n{list}\nأي وقت يناسبك؟', en: 'Available:\n{list}\nWhich works?', ru: 'Есть время:\n{list}\nЧто подходит?' },
  movedDay: { he: 'ביום שביקשת אין מקום. הכי קרוב:\n{list}', ar: 'لا يوجد مكان في اليوم المطلوب. الأقرب:\n{list}', en: 'Nothing that day. Closest:\n{list}', ru: 'В этот день мест нет. Ближайшее:\n{list}' },
  none: { he: 'אין כרגע מקום פנוי בשבועיים הקרובים. רוצה שאכניס אותך לרשימת ההמתנה? אפשר גם כאן: {link}', ar: 'لا يوجد مكان في الأسبوعين القادمين. للحجز: {link}', en: 'No openings in the next two weeks. You can also check: {link}', ru: 'Свободных мест на ближайшие две недели нет. Проверить можно тут: {link}' },
  askName: { he: 'מעולה. על איזה שם לרשום?', ar: 'ممتاز. على أي اسم أسجل؟', en: 'Great. What name should I put it under?', ru: 'Отлично. На какое имя записать?' },
  booked: { he: 'נקבע ✓ {when}.\nלשינוי או ביטול: {manage}', ar: 'تم الحجز ✓ {when}.\nللتغيير أو الإلغاء: {manage}', en: 'Booked ✓ {when}.\nTo change or cancel: {manage}', ru: 'Записано ✓ {when}.\nИзменить или отменить: {manage}' },
  bookedPolicy: { he: '\nמדיניות ביטול: {policy}', ar: '\nسياسة الإلغاء: {policy}', en: '\nCancellation policy: {policy}', ru: '\nПравила отмены: {policy}' },
  deposit: { he: 'שמרתי לך את {when} ✓ כדי לסגור צריך מקדמה של {amount} תוך {minutes} דקות:\n{pay}', ar: 'حجزت لك {when} ✓ لتأكيد الحجز يجب دفع عربون {amount} خلال {minutes} دقيقة:\n{pay}', en: 'Holding {when} for you ✓ Please pay a {amount} deposit within {minutes} minutes:\n{pay}', ru: 'Держу для вас {when} ✓ Внесите депозит {amount} в течение {minutes} мин:\n{pay}' },
  pendingApproval: { he: 'שלחתי לעסק את הבקשה ל{when}. נעדכן כשיאשרו ✓', ar: 'أرسلت طلبك لـ{when}. سنبلغك عند التأكيد ✓', en: 'Request sent for {when}. We will confirm soon ✓', ru: 'Запрос на {when} отправлен. Сообщим после подтверждения ✓' },
  taken: { he: 'אופס, השעה הזו נתפסה הרגע. יש גם:\n{list}', ar: 'عذراً، تم حجز هذا الوقت للتو. يوجد أيضاً:\n{list}', en: 'Oops, that time was just taken. Also available:\n{list}', ru: 'Упс, это время только что заняли. Есть ещё:\n{list}' },
  noAppts: { he: 'לא מצאתי תור עתידי על המספר הזה.', ar: 'لم أجد موعداً قادماً على هذا الرقم.', en: "I couldn't find an upcoming appointment for this number.", ru: 'Не нашёл предстоящих записей на этот номер.' },
  yourAppts: { he: 'התורים שלך:\n{list}', ar: 'مواعيدك:\n{list}', en: 'Your appointments:\n{list}', ru: 'Ваши записи:\n{list}' },
  whichAppt: { he: 'איזה תור?', ar: 'أي موعد؟', en: 'Which appointment?', ru: 'Какая запись?' },
  confirmCancel: { he: 'לבטל את התור {when}?', ar: 'إلغاء الموعد {when}؟', en: 'Cancel your appointment {when}?', ru: 'Отменить запись {when}?' },
  cancelled: { he: 'ביטלתי ✓ התור {when} בוטל.{fee}', ar: 'تم الإلغاء ✓ موعد {when}.{fee}', en: 'Cancelled ✓ {when}.{fee}', ru: 'Отменено ✓ {when}.{fee}' },
  fee: { he: ' לפי מדיניות הביטול ייתכן חיוב של {fee}.', ar: ' حسب سياسة الإلغاء قد يتم خصم {fee}.', en: ' Per the policy a fee of {fee} may apply.', ru: ' По правилам может быть удержано {fee}.' },
  keep: { he: 'סבבה, התור נשאר ✓', ar: 'تمام، الموعد باقٍ ✓', en: 'Okay, keeping it ✓', ru: 'Хорошо, запись остаётся ✓' },
  whenMove: { he: 'לאיזה יום ושעה להזיז? למשל "מחר בערב"', ar: 'إلى أي يوم ووقت؟ مثلاً "بكرة المسا"', en: 'Move to when? e.g. "tomorrow evening"', ru: 'На когда перенести? Например «завтра вечером»' },
  moved: { he: 'הזזתי ✓ התור עכשיו {when}.', ar: 'تم التغيير ✓ الموعد الآن {when}.', en: 'Moved ✓ Your appointment is now {when}.', ru: 'Перенесено ✓ Теперь запись {when}.' },
  handoff: { he: 'אני מעביר/ה את השיחה ל{biz}, יחזרו אליך כאן בהקדם 🙏', ar: 'سأحوّل المحادثة إلى {biz}، سيعودون إليك قريباً 🙏', en: "I'm passing this to {biz}. They'll reply here soon 🙏", ru: 'Передаю разговор в {biz}, вам скоро ответят 🙏' },
  medical: { he: 'זו שאלה שעדיף שבעל/ת העסק יענו עליה אישית. מעביר/ה אליהם, יחזרו אליך כאן 🙏', ar: 'هذا سؤال من الأفضل أن يجيب عليه صاحب العمل شخصياً. سأحوّله إليه 🙏', en: 'That is best answered personally by the business. Passing it on 🙏', ru: 'На это лучше ответит сам специалист. Передаю 🙏' },
  thanks: { he: 'בשמחה! 🙂', ar: 'على الرحب! 🙂', en: 'You are welcome! 🙂', ru: 'Пожалуйста! 🙂' },
  unknown: { he: 'לא בטוח שהבנתי 🙂 אפשר לכתוב למשל "תור לתספורת מחר בבוקר", "להזיז את התור" או "לבטל".', ar: 'لم أفهم تماماً 🙂 اكتب مثلاً "موعد حلاقة بكرة الصبح" أو "إلغاء".', en: 'Not sure I got that 🙂 Try "haircut tomorrow morning", "move my appointment" or "cancel".', ru: 'Не совсем понял 🙂 Напишите, например, «стрижка завтра утром», «перенести» или «отменить».' },
  hours: { he: 'שעות הפעילות:\n{hours}', ar: 'ساعات العمل:\n{hours}', en: 'Opening hours:\n{hours}', ru: 'Часы работы:\n{hours}' },
  address: { he: 'אנחנו ב{address}{waze}', ar: 'نحن في {address}{waze}', en: "We're at {address}{waze}", ru: 'Мы находимся: {address}{waze}' },
  prices: { he: 'המחירים (כולל מע"מ):\n{list}', ar: 'الأسعار (شامل الضريبة):\n{list}', en: 'Prices (incl. VAT):\n{list}', ru: 'Цены (с НДС):\n{list}' },
  notAllowed: { he: 'את זה עדיף לעשות מול העסק ישירות. מעביר/ה אליהם 🙏', ar: 'من الأفضل القيام بذلك مع العمل مباشرة. سأحوّلك 🙏', en: 'Best handled by the business directly. Passing it on 🙏', ru: 'Лучше решить это напрямую с бизнесом. Передаю 🙏' },
  yesCancel: { he: 'כן, לבטל', ar: 'نعم، إلغاء', en: 'Yes, cancel', ru: 'Да, отменить' },
  noKeep: { he: 'לא, להשאיר', ar: 'لا، إبقاء', en: 'No, keep it', ru: 'Нет, оставить' },
};
type Lang = 'he' | 'ar' | 'en' | 'ru';
const t = (k: keyof typeof L, lang: Lang, v: Record<string, any> = {}) => {
  let s = (L[k] as any)[lang] || (L[k] as any).he;
  for (const [a, b] of Object.entries(v)) s = s.split(`{${a}}`).join(b ?? '');
  return s;
};
const list = (xs: { label: string }[]) => xs.map((x, i) => `${i + 1}. ${x.label}`).join('\n');
const slotBtns = (xs: { time: string; label: string }[], dates: boolean) => xs.map((x, i) => ({ id: `slot:${i}`, title: (dates ? x.label.replace(/^יום /, '').replace(' ב-', ' ') : x.time).slice(0, 20) }));

function kbAnswer(text: string, kb: { question: string; answer: string }[]) {
  const words = norm(text).split(' ').filter((w) => w.length >= 3);
  let best: any = null;
  for (const k of kb) {
    const qw = norm(k.question).split(' ').filter((w) => w.length >= 3);
    const hits = qw.filter((w) => words.some((x) => x === w || x.includes(w) || w.includes(x))).length;
    const score = qw.length ? hits / qw.length : 0;
    if (hits >= 1 && score >= 0.34 && (!best || score > best.score)) best = { ...k, score };
  }
  return best?.answer || null;
}

export async function rulesTurn(c: T.BotCtx, raw: string, buttonId: string | null, st: State, custLang?: Lang): Promise<{ reply: Reply; state: State }> {
  const today = todayIn(c.biz.timezone);
  const p: Parsed = parse(raw || '', today);
  const lang: Lang = raw ? p.lang : custLang || 'he';
  const services = await T.listServices(c);
  const custRow = await c.q.one('SELECT name FROM customers WHERE phone=$1 AND deleted_at IS NULL AND merged_into IS NULL', [c.phone]);
  const known = custRow && custRow.name && custRow.name !== c.phone;

  const handoff = async (reason: string, key: 'handoff' | 'medical' | 'notAllowed' = 'handoff') => {
    await T.handoff(c, reason);
    return { reply: { text: t(key, lang, { biz: c.biz.name }), handoff: true }, state: {} as State };
  };

  // 1. רגיש: כעס, שאלה רפואית, בקשה לאדם
  if (p.sensitive === 'medical' && !buttonId) return handoff('שאלה רפואית', 'medical');
  if (p.sensitive === 'angry' && !buttonId) return handoff('לקוח/ה כועס/ת');
  if (p.intents.includes('human')) return handoff('ביקש/ה לדבר עם אדם');

  const offerSlots = async (serviceId: string, date: string | null, dayPart: any, timeMin: number | null, stage: 'choose_slot' | 'reschedule_slot', extra: Partial<State> = {}) => {
    const r = await T.checkAvailability(c, { serviceId, date, dayPart, timeMin });
    if (!r.slots.length) return { reply: { text: t('none', lang, { link: (await T.businessInfo(c)).bookLink }) }, state: {} as State };
    const multiDay = new Set(r.slots.map((s) => s.label.split(' ב-')[0])).size > 1 || !date;
    const text = r.movedDay ? t('movedDay', lang, { list: list(r.slots) }) : t('offer', lang, { list: list(r.slots) });
    return { reply: { text, buttons: slotBtns(r.slots, multiDay) }, state: { ...st, ...extra, stage, serviceId, offered: r.slots, date, dayPart } as State };
  };

  const doBook = async (start: string, serviceId: string, name?: string | null) => {
    const r: any = await T.book(c, { serviceId, start, name });
    if (!r.ok && r.error === 'need_name') return { reply: { text: t('askName', lang) }, state: { ...st, stage: 'ask_name', pendingStart: start, serviceId, nameAsks: (st.nameAsks || 0) + 1 } as State };
    if (!r.ok && r.error === 'slot_taken') {
      const alts = r.alternatives.slice(0, 3).map((a: any) => ({ start: a.start, label: a.label, time: a.label.split(' ב-')[1] }));
      if (!alts.length) return { reply: { text: t('none', lang, { link: '' }) }, state: {} };
      return { reply: { text: t('taken', lang, { list: list(alts) }), buttons: slotBtns(alts, true) }, state: { ...st, stage: 'choose_slot', offered: alts } as State };
    }
    if (!r.ok && r.error === 'not_allowed') return handoff('הבוט לא מורשה לקבוע', 'notAllowed');
    if (!r.ok) return handoff(r.message || 'לא ניתן לקבוע אונליין');
    if (r.status === 'pending_deposit') return { reply: { text: t('deposit', lang, { when: r.when, amount: r.deposit, minutes: r.holdMinutes, pay: r.payUrl }) }, state: {} };
    if (r.status === 'pending_approval') return { reply: { text: t('pendingApproval', lang, { when: r.when }) }, state: {} };
    const info = r.isNew ? t('bookedPolicy', lang, { policy: (await T.businessInfo(c)).policy }) : '';
    return { reply: { text: t('booked', lang, { when: r.when, manage: r.manage }) + info }, state: {} };
  };

  // 2. כפתורים
  if (buttonId) {
    const [kind, arg] = buttonId.split(':');
    if (kind === 'slot' && st.offered?.[+arg]) {
      const s = st.offered[+arg];
      if (st.stage === 'reschedule_slot' && st.apptId) {
        const r: any = await T.reschedule(c, st.apptId, s.start);
        if (r.ok) return { reply: { text: t('moved', lang, { when: r.when }) }, state: {} };
        if (r.error === 'not_allowed') return handoff('הזזה דרך הבוט כבויה', 'notAllowed');
        return offerSlots(st.serviceId!, st.date || null, st.dayPart, null, 'reschedule_slot', { apptId: st.apptId });
      }
      return doBook(s.start, st.serviceId!, known ? null : undefined);
    }
    if (kind === 'svc') return offerSlots(arg, st.date || null, st.dayPart, null, 'choose_slot', { intent: 'book' });
    if (kind === 'appt') {
      const a = st.appts?.find((x) => x.id === arg);
      if (st.intent === 'cancel') return { reply: { text: t('confirmCancel', lang, { when: a?.label || '' }), buttons: [{ id: 'yes', title: t('yesCancel', lang) }, { id: 'no', title: t('noKeep', lang) }] }, state: { ...st, stage: 'confirm_cancel', apptId: arg } };
      const svc = await c.q.one('SELECT service_id FROM appointment_items WHERE appointment_id=$1 LIMIT 1', [arg]);
      return { reply: { text: t('whenMove', lang) }, state: { ...st, stage: 'reschedule_slot', apptId: arg, serviceId: svc?.service_id, offered: [] } };
    }
    if (kind === 'yes' && st.stage === 'confirm_cancel' && st.apptId) {
      const r: any = await T.cancel(c, st.apptId);
      if (r.ok) return { reply: { text: t('cancelled', lang, { when: r.when, fee: r.fee ? t('fee', lang, { fee: r.fee }) : '' }) }, state: {} };
      if (r.error === 'not_allowed') return handoff('ביטול דרך הבוט כבוי', 'notAllowed');
      return { reply: { text: t('noAppts', lang) }, state: {} };
    }
    if (kind === 'no' && st.stage === 'confirm_cancel') return { reply: { text: t('keep', lang) }, state: {} };
  }

  // 3. שלבים פתוחים
  if (st.stage === 'ask_name' && st.pendingStart && st.serviceId) {
    const name = extractName(raw);
    if (name) return doBook(st.pendingStart, st.serviceId, name);
    if ((st.nameAsks || 0) >= 2) return handoff('לא הצלחתי לקבל שם');
    return { reply: { text: t('askName', lang) }, state: { ...st, nameAsks: (st.nameAsks || 0) + 1 } };
  }
  if (st.stage === 'confirm_cancel' && st.apptId) {
    if (p.intents.includes('yes') || p.intents.includes('cancel')) return rulesTurn(c, '', 'yes', st, lang);
    if (p.intents.includes('no')) return rulesTurn(c, '', 'no', st, lang);
  }
  if ((st.stage === 'choose_slot' || st.stage === 'reschedule_slot') && st.offered?.length && !p.intents.some((i) => ['cancel', 'my_appts', 'price', 'hours', 'address'].includes(i))) {
    let idx: number | null = p.choice ? p.choice - 1 : null;
    if (idx === null && p.timeMin !== null && !p.date) idx = st.offered.findIndex((s) => { const tm = s.label.split(' ב-')[1]; const [h, m] = (tm || '0:0').split(':').map(Number); return h * 60 + m === p.timeMin || (h % 12) * 60 + m === p.timeMin! % (12 * 60); });
    if (idx === null && p.intents.includes('yes') && st.offered.length === 1) idx = 0;
    if (idx !== null && idx >= 0 && st.offered[idx]) return rulesTurn(c, '', `slot:${idx}`, st, lang);
    if (p.date || p.dayPart || p.timeMin !== null) return offerSlots(st.serviceId!, p.date || st.date || null, p.dayPart, p.timeMin, st.stage, st.stage === 'reschedule_slot' ? { apptId: st.apptId } : {});
    if (p.intents.includes('no')) return { reply: { text: t('whenMove', lang) }, state: st };
  }
  if (st.stage === 'choose_service' && !p.intents.some((i) => ['cancel', 'reschedule', 'my_appts'].includes(i))) {
    const m = matchServices(raw, services);
    if (m.length >= 1) return offerSlots(m[0].id, st.date || p.date || null, st.dayPart || p.dayPart, p.timeMin, 'choose_slot', { intent: 'book' });
    if (p.choice && services[p.choice - 1]) return offerSlots(services[p.choice - 1].id, st.date || null, st.dayPart, null, 'choose_slot');
  }

  // 4. כוונות
  const i = p.intents;
  if (i.includes('cancel') || i.includes('reschedule')) {
    const appts = await T.myAppointments(c);
    if (!appts.length) return { reply: { text: t('noAppts', lang) }, state: {} };
    const intent = i.includes('cancel') ? 'cancel' : 'reschedule';
    if (appts.length > 1) return { reply: { text: t('whichAppt', lang) + '\n' + list(appts.map((a) => ({ label: `${a.label} · ${a.services}` }))), buttons: appts.slice(0, 3).map((a) => ({ id: `appt:${a.id}`, title: a.label.slice(0, 20) })) }, state: { intent, stage: 'choose_appt', appts } };
    const a = appts[0];
    if (intent === 'cancel') return { reply: { text: t('confirmCancel', lang, { when: a.label }), buttons: [{ id: 'yes', title: t('yesCancel', lang) }, { id: 'no', title: t('noKeep', lang) }] }, state: { intent, stage: 'confirm_cancel', apptId: a.id } };
    const svc = await c.q.one('SELECT service_id FROM appointment_items WHERE appointment_id=$1 LIMIT 1', [a.id]);
    if (p.date || p.dayPart || p.timeMin !== null) return offerSlots(svc.service_id, p.date, p.dayPart, p.timeMin, 'reschedule_slot', { apptId: a.id, intent: 'reschedule' });
    return { reply: { text: t('whenMove', lang) }, state: { intent, stage: 'reschedule_slot', apptId: a.id, serviceId: svc.service_id, offered: [] } };
  }
  if (st.stage === 'reschedule_slot' && st.apptId && (p.date || p.dayPart || p.timeMin !== null)) return offerSlots(st.serviceId!, p.date, p.dayPart, p.timeMin, 'reschedule_slot', { apptId: st.apptId });
  if (i.includes('my_appts')) {
    const appts = await T.myAppointments(c);
    return { reply: { text: appts.length ? t('yourAppts', lang, { list: appts.map((a) => `• ${a.label} · ${a.services}`).join('\n') }) : t('noAppts', lang) }, state: {} };
  }
  const kbFirst = kbAnswer(raw, (await T.businessInfo(c)).knowledge);
  if (kbFirst && !i.includes('book') && !i.includes('cancel') && !i.includes('reschedule')) return { reply: { text: kbFirst }, state: st };
  // "מגיע/ה" בלי הקשר: אישור התור הקרוב
  if (i.includes('yes') && !st.stage) {
    const appts = await T.myAppointments(c);
    const next = appts.find((a) => a.status === 'booked' && new Date(a.start).getTime() - Date.now() < 48 * 3600000);
    if (next) {
      await c.q("UPDATE appointments SET status='confirmed', confirmed_at=now(), version=version+1, attention=NULL WHERE id=$1 AND status='booked'", [next.id]);
      return { reply: { text: ({ he: 'מעולה, נתראה ✓', ar: 'ممتاز، نراك ✓', en: 'Great, see you ✓', ru: 'Отлично, до встречи ✓' } as any)[lang] }, state: {} };
    }
  }
  if (i.includes('price')) {
    const m = matchServices(raw, services);
    const shown = m.length ? m : services;
    return { reply: { text: t('prices', lang, { list: shown.map((s: any) => `• ${s.name}: ${s.price_type === 'from' ? 'החל מ-' : ''}${shekel(s.price_agorot)}`).join('\n') }) }, state: st };
  }
  if (i.includes('hours')) return { reply: { text: t('hours', lang, { hours: (await T.businessInfo(c)).hours }) }, state: st };
  if (i.includes('address')) { const b = await T.businessInfo(c); return { reply: { text: t('address', lang, { address: [b.address, b.city].filter(Boolean).join(', ') || '—', waze: b.waze ? `\n${b.waze}` : '' }) }, state: st }; }
  if (i.includes('book') || p.date || p.dayPart) {
    const m = matchServices(raw, services);
    const svcId = m.length === 1 ? m[0].id : services.length === 1 ? services[0].id : m.length > 1 ? null : null;
    if (svcId) return offerSlots(svcId, p.date, p.dayPart, p.timeMin, 'choose_slot', { intent: 'book' });
    const opts = (m.length > 1 ? m : services).slice(0, 10);
    return { reply: { text: t('whichService', lang) + '\n' + list(opts.map((s: any) => ({ label: s.name }))), buttons: opts.slice(0, 3).map((s: any) => ({ id: `svc:${s.id}`, title: s.name.slice(0, 20) })) }, state: { stage: 'choose_service', intent: 'book', date: p.date, dayPart: p.dayPart } };
  }
  if (i.includes('thanks')) return { reply: { text: t('thanks', lang) }, state: {} };
  if (i.includes('greeting')) return { reply: { text: t('hi', lang, { biz: c.biz.name }), buttons: services.slice(0, 3).map((s: any) => ({ id: `svc:${s.id}`, title: s.name.slice(0, 20) })) }, state: { stage: 'choose_service', intent: 'book' } };
  const m = matchServices(raw, services);
  if (m.length === 1) return offerSlots(m[0].id, p.date, p.dayPart, p.timeMin, 'choose_slot', { intent: 'book' });
  const fails = (st.fails || 0) + 1;
  if (fails >= 3) return handoff('הבוט לא הבין');
  return { reply: { text: t('unknown', lang) }, state: { ...st, fails } };
}
