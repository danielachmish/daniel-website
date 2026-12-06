// תבניות הודעה ב-4 שפות. {name} וכו' מוחלפים בערכים.
export type Lang = 'he' | 'ar' | 'en' | 'ru';
type T = Record<Lang, string>;

export const TPL = {
  booked: {
    he: 'היי {name}, התור שלך ב{biz} נקבע ✓\n{service}\n{when}\n{address}',
    ar: 'مرحباً {name}، تم حجز موعدك في {biz} ✓\n{service}\n{when}\n{address}',
    en: 'Hi {name}, your appointment at {biz} is booked ✓\n{service}\n{when}\n{address}',
    ru: 'Здравствуйте, {name}! Ваша запись в {biz} подтверждена ✓\n{service}\n{when}\n{address}',
  },
  pending_approval: {
    he: 'היי {name}, קיבלנו את בקשת התור שלך ב{biz} ל{when}. נעדכן כשהעסק יאשר.',
    ar: 'مرحباً {name}، استلمنا طلب الموعد في {biz} ل{when}. سنبلغك عند التأكيد.',
    en: 'Hi {name}, we got your request at {biz} for {when}. We will update you once approved.',
    ru: 'Здравствуйте, {name}! Ваш запрос в {biz} на {when} получен. Сообщим после подтверждения.',
  },
  deposit: {
    he: 'היי {name}, כדי לשמור את התור ב{biz} ל{when} צריך לשלם מקדמה של {amount}. השעה שמורה לך ל-{minutes} דקות:\n{link}',
    ar: 'مرحباً {name}، لتأكيد موعدك في {biz} ل{when} يجب دفع عربون {amount}. الموعد محجوز لمدة {minutes} دقيقة:\n{link}',
    en: 'Hi {name}, to hold your appointment at {biz} for {when}, please pay a {amount} deposit within {minutes} minutes:\n{link}',
    ru: 'Здравствуйте, {name}! Чтобы сохранить запись в {biz} на {when}, внесите депозит {amount} в течение {minutes} мин:\n{link}',
  },
  hold_expired: {
    he: 'השעה ב{biz} ל{when} שוחררה כי המקדמה לא שולמה. רוצה לקבוע מחדש? {link}',
    ar: 'تم إلغاء حجز {when} في {biz} لعدم دفع العربون. لإعادة الحجز: {link}',
    en: 'Your hold at {biz} for {when} was released because the deposit was not paid. Book again: {link}',
    ru: 'Бронь в {biz} на {when} снята: депозит не оплачен. Записаться снова: {link}',
  },
  reminder: {
    he: 'תזכורת: יש לך תור ב{biz} {when}. מגיע/ה?',
    ar: 'تذكير: لديك موعد في {biz} {when}. هل ستحضر؟',
    en: 'Reminder: you have an appointment at {biz} {when}. Are you coming?',
    ru: 'Напоминание: у вас запись в {biz} {when}. Придёте?',
  },
  rescheduled: {
    he: 'התור שלך ב{biz} הוזז ל{when} ✓',
    ar: 'تم تغيير موعدك في {biz} إلى {when} ✓',
    en: 'Your appointment at {biz} was moved to {when} ✓',
    ru: 'Ваша запись в {biz} перенесена на {when} ✓',
  },
  cancelled: {
    he: 'התור שלך ב{biz} ל{when} בוטל. {extra}',
    ar: 'تم إلغاء موعدك في {biz} ل{when}. {extra}',
    en: 'Your appointment at {biz} for {when} was cancelled. {extra}',
    ru: 'Ваша запись в {biz} на {when} отменена. {extra}',
  },
  approved: {
    he: 'העסק {biz} אישר את התור שלך ל{when} ✓',
    ar: 'أكد {biz} موعدك ل{when} ✓',
    en: '{biz} approved your appointment for {when} ✓',
    ru: '{biz} подтвердил вашу запись на {when} ✓',
  },
  offer: {
    he: 'היי {name}, התפנה מקום ב{biz}: {when} ({service}). רוצה אותו? ההצעה תקפה ל-{minutes} דקות.',
    ar: 'مرحباً {name}، توفر موعد في {biz}: {when} ({service}). هل تريده؟ العرض ساري {minutes} دقيقة.',
    en: 'Hi {name}, a spot opened at {biz}: {when} ({service}). Want it? Offer valid {minutes} minutes.',
    ru: 'Здравствуйте, {name}! В {biz} освободилось место: {when} ({service}). Хотите? Предложение действует {minutes} мин.',
  },
  offer_earlier: {
    he: 'היי {name}, התפנה מקום מוקדם יותר ב{biz}: {when}. רוצה להקדים את התור שלך? ההצעה תקפה ל-{minutes} דקות.',
    ar: 'مرحباً {name}، توفر موعد أبكر في {biz}: {when}. هل تريد تقديم موعدك؟ العرض ساري {minutes} دقيقة.',
    en: 'Hi {name}, an earlier spot opened at {biz}: {when}. Move your appointment up? Valid {minutes} minutes.',
    ru: 'Здравствуйте, {name}! В {biz} освободилось более раннее время: {when}. Перенести запись? {minutes} мин.',
  },
  offer_taken: {
    he: 'המקום כבר נתפס, מצטערים. נמשיך לעדכן אותך.',
    ar: 'تم حجز الموعد بالفعل، نعتذر. سنستمر في إبلاغك.',
    en: 'Sorry, the spot was already taken. We will keep you posted.',
    ru: 'Извините, место уже занято. Мы сообщим о новых.',
  },
  running_late: {
    he: 'עדכון מ{biz}: אנחנו מאחרים בכ-{minutes} דקות לתור שלך היום ב-{time}. מתנצלים!',
    ar: 'تحديث من {biz}: نتأخر حوالي {minutes} دقيقة عن موعدك اليوم في {time}. نعتذر!',
    en: 'Update from {biz}: we are running about {minutes} minutes late for your {time} appointment today. Sorry!',
    ru: 'Сообщение от {biz}: мы задерживаемся примерно на {minutes} мин. к вашей записи сегодня в {time}. Извините!',
  },
  missed_call: {
    he: 'היי, ראינו שהתקשרת ל{biz} 👋 רוצה לקבוע תור? אפשר לכתוב לי כאן, או לקבוע לבד: {link}',
    ar: 'مرحباً، رأينا أنك اتصلت بـ{biz} 👋 هل تريد حجز موعد؟ اكتب لي هنا أو احجز مباشرة: {link}',
    en: 'Hi, we saw you called {biz} 👋 Want to book? Write to me here, or book yourself: {link}',
    ru: 'Здравствуйте! Вы звонили в {biz} 👋 Хотите записаться? Напишите здесь или запишитесь сами: {link}',
  },
} satisfies Record<string, T>;

export const BTN = {
  coming: { he: 'מגיע/ה ✓', ar: 'سأحضر ✓', en: "I'm coming ✓", ru: 'Приду ✓' },
  change: { he: 'צריך לשנות', ar: 'أريد التغيير', en: 'Need to change', ru: 'Изменить' },
  cancel: { he: 'לבטל', ar: 'إلغاء', en: 'Cancel', ru: 'Отменить' },
  yes: { he: 'כן, אני רוצה', ar: 'نعم، أريده', en: 'Yes, I want it', ru: 'Да, хочу' },
  no: { he: 'לא, תודה', ar: 'لا، شكراً', en: 'No, thanks', ru: 'Нет, спасибо' },
  calendar: { he: 'הוסף ליומן', ar: 'أضف للتقويم', en: 'Add to calendar', ru: 'В календарь' },
} satisfies Record<string, T>;

export function render(tpl: T, lang: Lang, vars: Record<string, string | number | undefined | null>) {
  let s = tpl[lang] || tpl.he;
  for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(v == null ? '' : String(v));
  return s.replace(/\n{2,}/g, '\n').trim();
}
