// הבנת הודעות בלי מודל (גיבוי ובדיקות): עברית, ערבית, אנגלית ורוסית, כולל סלנג ושגיאות כתיב.
import { addDays, weekdayOf } from '@/lib/time';

export type Intent = 'greeting' | 'book' | 'cancel' | 'reschedule' | 'my_appts' | 'price' | 'hours' | 'address' | 'human' | 'thanks' | 'yes' | 'no' | 'unknown';
export type Parsed = {
  intents: Intent[];
  date: string | null; // YYYY-MM-DD
  dayPart: 'morning' | 'afternoon' | 'evening' | null;
  timeMin: number | null;
  choice: number | null; // 1..3
  sensitive: 'angry' | 'medical' | null;
  lang: 'he' | 'ar' | 'en' | 'ru';
  text: string;
};

export function norm(s: string) {
  return s.toLowerCase().replace(/[֑-ׇ]/g, '').replace(/[״"׳'`]/g, '').replace(/[?!.,;:()\[\]{}…\-–—]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function detectLang(s: string): Parsed['lang'] {
  if (/[؀-ۿ]/.test(s)) return 'ar';
  if (/[Ѐ-ӿ]/.test(s)) return 'ru';
  if (/[֐-׿]/.test(s)) return 'he';
  if (/[a-z]/i.test(s)) return 'en';
  return 'he';
}

const has = (t: string, words: (string | RegExp)[]) => words.some((w) => (typeof w === 'string' ? (' ' + t + ' ').includes(' ' + w) || t.includes(w) : w.test(t)));

const W = {
  book: ['תור', 'תורר', 'תורים', 'לקבוע', 'לקבע', 'לזמן', 'להזמין', 'אפשר להגיע', 'פנוי', 'פנויה', 'מקום', 'יש לך', 'יש לכם', 'יש מקום', 'לקבוע', 'בא לי', 'רוצה לבוא', 'להסתפר', 'להגיע', 'מתי אפשר', 'מתי יש',
    'موعد', 'دور', 'احجز', 'حجز', 'بدي', 'فاضي', 'book', 'appointment', 'appt', 'slot', 'available', 'availability', 'schedule', 'записаться', 'запись', 'записать', 'свободн', 'окошко'],
  cancel: ['לבטל', 'לבטלל', 'ביטול', 'מבטל', 'מבטלת', 'בטל', 'לא אגיע', 'לא אוכל להגיע', 'לא יכול להגיע', 'לא יכולה להגיע', 'לא מגיע', 'לא מגיעה', 'الغاء', 'إلغاء', 'الغي', 'ألغي', 'cancel', 'отмен', 'не приду'],
  reschedule: ['להזיז', 'להזיזז', 'הזזה', 'לשנות', 'לדחות', 'להקדים', 'שינוי', 'להחליף שעה', 'תזיז', 'תזיזי', 'אחרת', 'تغيير', 'اغير', 'أغير', 'تأجيل', 'reschedule', 'move', 'change', 'перенес', 'перенос', 'поменять'],
  my: ['התור שלי', 'התורים שלי', 'מתי התור', 'מתי יש לי', 'יש לי תור', 'متى موعدي', 'موعدي', 'my appointment', 'when is my', 'моя запись', 'когда у меня'],
  price: ['כמה עולה', 'כמה זה עולה', 'מחיר', 'מחירים', 'כמה זה', 'עלות', 'מחירון', 'بكم', 'سعر', 'كم', 'price', 'cost', 'how much', 'сколько стоит', 'цена'],
  hours: ['שעות פתיחה', 'מתי פתוח', 'מתי אתם פתוחים', 'עד מתי', 'פתוחים', 'שעות', 'ساعات', 'مفتوح', 'opening hours', 'open', 'hours', 'часы работы', 'открыт'],
  address: ['כתובת', 'איפה אתם', 'איפה זה', 'איך מגיעים', 'מיקום', 'חניה', 'وين', 'عنوان', 'address', 'where are you', 'location', 'адрес', 'где вы'],
  human: ['נציג', 'בן אדם', 'בנאדם', 'אדם אמיתי', 'לדבר עם', 'תעבירו', 'תעביר', 'בעל העסק', 'מישהו אמיתי', 'רובוט', 'موظف', 'انسان', 'إنسان', 'human', 'real person', 'agent', 'representative', 'человек', 'оператор'],
  thanks: ['תודה', 'תודה רבה', 'תנקס', 'סבבה תודה', 'شكرا', 'شكراً', 'thanks', 'thank you', 'thx', 'спасибо'],
  greeting: ['היי', 'הי', 'שלום', 'אהלן', 'הלו', 'בוקר טוב', 'ערב טוב', 'מה נשמע', 'مرحبا', 'اهلا', 'أهلا', 'hi', 'hello', 'hey', 'привет', 'здравствуйте'],
  yes: ['כן', 'כן בטח', 'בטח', 'סגור', 'סבבה', 'אוקיי', 'אוקי', 'אוק', 'יאללה', 'מעולה', 'בדיוק', 'נכון', 'מאשר', 'מאשרת', 'מגיע', 'מגיעה', 'نعم', 'اه', 'أكيد', 'تمام', 'ماشي', 'yes', 'yep', 'yeah', 'sure', 'ok', 'okay', 'confirm', 'да', 'ок', 'хорошо', 'подтверждаю'],
  no: ['לא', 'לא תודה', 'אין צורך', 'עזוב', 'עזבי', 'لا', 'no', 'nope', 'нет'],
  angry: ['מעצבן', 'מעצבנים', 'חוצפה', 'גרוע', 'זלזול', 'נמאס', 'שערוריה', 'שערורייה', 'ביזיון', 'בושה', 'רמאים', 'גנבים', 'תביעה', 'לתבוע', 'אכזבה', 'מאוכזב', 'מאוכזבת', 'עצבני', 'זבל', 'مسخرة', 'حرامية', 'scam', 'terrible', 'awful', 'disgusting', 'lawsuit', 'ужасн', 'безобраз'],
  medical: ['כאב', 'כאבים', 'דימום', 'הריון', 'בהריון', 'אלרגיה', 'אלרגי', 'תרופה', 'תרופות', 'דלקת', 'פצע', 'מחלה', 'חולה', 'סוכרת', 'לחץ דם', 'ניתוח', 'רגישות', 'פריחה', 'זיהום', 'حامل', 'حساسية', 'دواء', 'ألم', 'pregnant', 'allergy', 'allergic', 'medication', 'pain', 'infection', 'беремен', 'аллерг', 'боль'],
};

const HE_DAYS: Record<string, number> = { ראשון: 0, שני: 1, שלישי: 2, רביעי: 3, חמישי: 4, שישי: 5, שבת: 6 };
const LETTER_DAYS: Record<string, number> = { א: 0, ב: 1, ג: 2, ד: 3, ה: 4, ו: 5 };
const AR_DAYS: Record<string, number> = { الأحد: 0, الاحد: 0, الإثنين: 1, الاثنين: 1, الثلاثاء: 2, الأربعاء: 3, الاربعاء: 3, الخميس: 4, الجمعة: 5, السبت: 6 };
const EN_DAYS: Record<string, number> = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6, sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5 };
const RU_DAYS: Record<string, number> = { воскресенье: 0, понедельник: 1, вторник: 2, среду: 3, среда: 3, четверг: 4, пятницу: 5, пятница: 5, субботу: 6 };
const HE_NUM: Record<string, number> = { אחת: 1, שתיים: 2, שתים: 2, שלוש: 3, ארבע: 4, חמש: 5, שש: 6, שבע: 7, שמונה: 8, תשע: 9, עשר: 10, 'אחת עשרה': 11, 'שתים עשרה': 12 };

function nextWeekday(today: string, wd: number, nextWeek = false) {
  const cur = weekdayOf(today);
  if (nextWeek) return addDays(today, 7 - cur + wd);
  return addDays(today, (wd - cur + 7) % 7);
}

export function parse(raw: string, today: string): Parsed {
  const text = norm(raw);
  const lang = detectLang(raw);
  const intents: Intent[] = [];
  const push = (i: Intent, c: boolean) => c && intents.push(i);
  push('cancel', has(text, W.cancel));
  push('reschedule', has(text, W.reschedule) && !has(text, ['לשנות את השם']));
  push('my_appts', has(text, W.my));
  push('price', has(text, W.price));
  push('hours', has(text, W.hours) && !/\d/.test(text));
  push('address', has(text, W.address));
  push('human', has(text, W.human));
  push('book', has(text, W.book) && !intents.includes('cancel'));
  push('thanks', has(text, W.thanks));
  push('greeting', has(text, W.greeting) && text.split(' ').length <= 4);
  const words = text.split(' ');
  push('yes', words.length <= 4 && has(text, W.yes) && !text.startsWith('לא'));
  push('no', words.length <= 3 && (words[0] === 'לא' || has(text, W.no.filter((w) => w !== 'לא'))) && !intents.includes('cancel'));

  // תאריך
  let date: string | null = null;
  const nextWeek = /(שבוע הבא|בשבוע הבא|next week|الاسبوع الجاي|следующ)/.test(text);
  if (/(מחרתיים|بعد بكرة|بعد بكره|day after tomorrow|послезавтра)/.test(text)) date = addDays(today, 2);
  else if (/(מחר|מאחר בבוקר|מחרר|بكرة|بكره|غدا|غداً|tomorrow|tmrw|tmr|завтра)/.test(text)) date = addDays(today, 1);
  else if (/(היום|הערב|עכשיו|اليوم|today|tonight|сегодня)/.test(text)) date = today;
  if (!date) {
    for (const [n, wd] of Object.entries(HE_DAYS)) if (new RegExp(`(יום |ב|ל)?${n}( |$)`).test(text) && !/שבת שלום/.test(text)) { date = nextWeekday(today, wd, nextWeek); break; }
  }
  if (!date) { const m = text.match(/(?:^| )(?:ביום |יום )([אבגדהו])(?: |$)/); if (m) date = nextWeekday(today, LETTER_DAYS[m[1]], nextWeek); }
  if (!date) for (const [n, wd] of Object.entries(AR_DAYS)) if (raw.includes(n)) { date = nextWeekday(today, wd, nextWeek); break; }
  if (!date) for (const [n, wd] of Object.entries(EN_DAYS)) if (new RegExp(`\\b${n}\\b`).test(text)) { date = nextWeekday(today, wd, nextWeek); break; }
  if (!date) for (const [n, wd] of Object.entries(RU_DAYS)) if (text.includes(n)) { date = nextWeekday(today, wd, nextWeek); break; }
  if (!date) {
    const m = text.match(/(?:^|\D)(\d{1,2})[/.](\d{1,2})(?:[/.](\d{2,4}))?(?:\D|$)/);
    if (m) {
      const [y0] = today.split('-').map(Number);
      const dd = +m[1], mm = +m[2];
      if (dd >= 1 && dd <= 31 && mm >= 1 && mm <= 12) {
        let y = m[3] ? (+m[3] < 100 ? 2000 + +m[3] : +m[3]) : y0;
        let cand = `${y}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
        if (!m[3] && cand < today) cand = `${y + 1}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
        date = cand;
      }
    }
  }
  if (!date && nextWeek) date = nextWeekday(today, 0, true);

  // חלק ביום
  let dayPart: Parsed['dayPart'] = null;
  if (/(בבוקר|בוקר|morning|صبح|الصبح|утр)/.test(text) && !/בוקר טוב/.test(text)) dayPart = 'morning';
  else if (/(אחה צ|אחהצ|אחר הצהריים|אחרי הצהריים|צהריים|בצהריים|afternoon|بعد الظهر|العصر|после обеда|днём|днем)/.test(text)) dayPart = 'afternoon';
  else if (/(בערב|ערב|evening|tonight|الليل|المسا|مساء|вечер)/.test(text) && !/ערב טוב/.test(text)) dayPart = 'evening';
  if (!dayPart && /הערב/.test(text)) dayPart = 'evening';

  // שעה מדויקת
  let timeMin: number | null = null;
  const tm = raw.match(/(?:^|\D)([01]?\d|2[0-3])[:.]([0-5]\d)(?:\D|$)/);
  if (tm) timeMin = +tm[1] * 60 + +tm[2];
  else {
    const t2 = text.match(/(?:ב|בשעה |at |في |в )(\d{1,2})(?:\s|$)/);
    if (t2) { let h = +t2[1]; if (h >= 1 && h <= 7) h += 12; if (h <= 23) timeMin = h * 60; }
    else for (const [w, n] of Object.entries(HE_NUM)) if (new RegExp(`(?:^| )(?:ב|בשעה )${w}( |$)`).test(text)) { let h = n; if (h <= 7) h += 12; timeMin = h * 60 + (/(וחצי)/.test(text) ? 30 : 0); break; }
  }
  if (timeMin !== null && /וחצי/.test(text) && timeMin % 60 === 0) timeMin += 30;
  if (timeMin !== null && dayPart === 'evening' && timeMin < 12 * 60) timeMin += 12 * 60;
  if (timeMin !== null && dayPart === 'morning' && timeMin >= 13 * 60) timeMin -= 12 * 60;

  // בחירה מתוך אפשרויות (1/2/3, "הראשונה", "השנייה")
  let choice: number | null = null;
  const ch = text.match(/^(?:אפשרות |מספר |option |#)?([1-3])$/);
  if (ch) choice = +ch[1];
  else if (/(הראשון|הראשונה|first|الأول|الاول|перв)/.test(text)) choice = 1;
  else if (/(השני |השנייה|השניה|second|الثاني|втор)/.test(text + ' ')) choice = 2;
  else if (/(השלישי|השלישית|third|الثالث|трет)/.test(text)) choice = 3;
  else if (/(האחרון|האחרונה|last)/.test(text)) choice = 3;

  const sensitive = has(text, W.angry) ? 'angry' : has(text, W.medical) ? 'medical' : null;
  if (!intents.length && (date || dayPart || timeMin !== null)) intents.push('book');
  if (!intents.length) intents.push('unknown');
  return { intents, date, dayPart, timeMin, choice, sensitive, lang, text };
}

// התאמת שירות לפי שם, מילים נרדפות ושגיאות כתיב
const SYN: [RegExp, string[]][] = [
  [/(להסתפר|תספורת|תספורתת|לספר|סיפור שיער|haircut|cut|حلاقة|حلاقه|قص شعر|стрижк|постричь)/, ['תספורת']],
  [/(זקן|beard|لحية|бород)/, ['זקן']],
  [/(גבות|גבה|eyebrow|brow|حواجب|бров)/, ['גבות']],
  [/(לק|ג ?ל|גל|ציפורני|מניקור|manicure|gel|nails|اظافر|أظافر|маникюр|ногт)/, ['לק', 'ג׳ל', 'ג\'ל', 'ציפורניים', 'בניה']],
  [/(פדיקור|pedicure|باديكير|педикюр)/, ['פדיקור']],
  [/(פן|פאן|blow ?dry|سشوار|укладк)/, ['פן']],
  [/(צבע|גוונים|color|colour|صبغة|окрашиван)/, ['צבע', 'גוונים']],
  [/(עיסוי|מסאז|massage|مساج|массаж)/, ['עיסוי']],
  [/(פנים|טיפול פנים|facial|تنظيف بشرة|чистк)/, ['פנים']],
  [/(שעווה|הסרת שיער|wax|واكس|депиляц)/, ['שעווה']],
  [/(אימון|לאמן|training|workout|تمرين|тренировк)/, ['אימון']],
  [/(פילאטיס|pilates|بيلاتس|пилатес)/, ['פילאטיס']],
  [/(מגרש|פאדל|טניס|court|padel|tennis|ملعب|корт|падел)/, ['מגרש']],
  [/(ילד|ילדה|ילדים|הבן שלי|הבת שלי|kid|child|ولد|ребен)/, ['ילד']],
  [/(פגישה|טיפול|session|meeting|جلسة|сеанс|консультац)/, ['פגישה', 'טיפול']],
];

function lev(a: string, b: string) {
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[m][n];
}

export function matchServices(text: string, services: { id: string; name: string }[]): { id: string; name: string }[] {
  const t = norm(text);
  const scores = services.map((s) => {
    const name = norm(s.name);
    let score = 0;
    if (t.includes(name)) score += 10;
    const nameWords = name.split(' ').filter((w) => w.length > 1);
    const tWords = t.split(' ');
    for (const nw of nameWords) {
      if (tWords.some((w) => w === nw || w === 'ה' + nw || w === 'ל' + nw || w === 'ב' + nw)) score += 3;
      else if (nw.length >= 4 && tWords.some((w) => w.length >= 4 && lev(w.replace(/^[הלבו]/, ''), nw) <= 1)) score += 2;
    }
    for (const [re, keys] of SYN) if (re.test(t) && keys.some((k) => name.includes(norm(k)))) score += 4;
    // "תספורת + זקן" מקבל עדיפות רק אם הוזכרו שניהם
    if (/\+| ו/.test(s.name) && nameWords.length > 1) {
      const all = nameWords.filter((w) => w !== '+').every((w) => t.includes(w.replace(/^ו/, '')));
      if (!all) score -= 3;
    }
    return { s, score };
  });
  const best = Math.max(0, ...scores.map((x) => x.score));
  if (best < 3) return [];
  const tied = scores.filter((x) => x.score === best).map((x) => x.s);
  // תיקו על מילה משותפת ("תספורת" מול "תספורת גבר"/"תספורת ילד"): בוחרים את השירות הראשי (הראשון בסדר התצוגה)
  if (tied.length > 1 && best < 10) {
    const firstWord = (n: string) => norm(n).split(' ')[0];
    if (tied.every((x) => firstWord(x.name) === firstWord(tied[0].name))) return [tied[0]];
  }
  return tied;
}

export function extractName(raw: string): string | null {
  let t = raw.trim().replace(/[.!,]/g, '');
  t = t.replace(/^(קוראים לי|השם שלי|שמי|אני|my name is|i am|i'm|اسمي|انا|أنا|меня зовут|я)\s+/i, '');
  if (!t || t.length > 40 || /\d/.test(t)) return null;
  const words = t.split(/\s+/);
  if (words.length > 4) return null;
  if (/(תור|מחר|היום|לבטל|כן|לא|שעה|בוקר|ערב)/.test(t)) return null;
  return t;
}
