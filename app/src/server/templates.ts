// תבניות מוכנות לפי סוג עסק: שירותים, משכים, מחירים ושעות. הכול ניתן לעריכה.
type Svc = { name: string; min: number; price: number; category?: string; after?: number; room?: boolean };
export type Template = { label: string; services: Svc[]; hours: { days: number[]; from: string; to: string; friTo?: string }; cancelHours: number; roomLabel?: string };

export const TEMPLATES: Record<string, Template> = {
  barber: { label: 'מספרה', cancelHours: 3, hours: { days: [0, 1, 2, 3, 4, 5], from: '09:00', to: '20:00', friTo: '14:00' }, services: [
    { name: 'תספורת גבר', min: 30, price: 80 }, { name: 'תספורת + זקן', min: 45, price: 110 }, { name: 'עיצוב זקן', min: 15, price: 40 }, { name: 'תספורת ילד', min: 20, price: 60 },
  ] },
  hair: { label: 'עיצוב שיער', cancelHours: 24, hours: { days: [0, 1, 2, 3, 4, 5], from: '09:00', to: '19:00', friTo: '14:00' }, services: [
    { name: 'תספורת אישה', min: 60, price: 180 }, { name: 'פן', min: 45, price: 120 }, { name: 'צבע שורש', min: 90, price: 280, after: 10 }, { name: 'גוונים', min: 150, price: 550 },
  ] },
  nails: { label: 'ציפורניים', cancelHours: 24, hours: { days: [0, 1, 2, 3, 4], from: '09:00', to: '19:00' }, services: [
    { name: 'לק ג׳ל ידיים', min: 60, price: 130, after: 10 }, { name: 'בניה בג׳ל', min: 90, price: 220, after: 10 }, { name: 'מילוי', min: 75, price: 170, after: 10 }, { name: 'פדיקור', min: 60, price: 150 },
  ] },
  cosmetics: { label: 'קוסמטיקה', cancelHours: 24, roomLabel: 'חדר טיפולים', hours: { days: [0, 1, 2, 3, 4], from: '09:00', to: '19:00' }, services: [
    { name: 'טיפול פנים קלאסי', min: 75, price: 300, after: 15, room: true }, { name: 'עיצוב גבות', min: 20, price: 70 }, { name: 'שעווה רגליים', min: 45, price: 150, room: true },
  ] },
  therapy: { label: 'מטפל/ת', cancelHours: 24, roomLabel: 'חדר', hours: { days: [0, 1, 2, 3, 4], from: '08:00', to: '20:00' }, services: [
    { name: 'פגישה', min: 50, price: 400, after: 10, room: true }, { name: 'פגישת היכרות', min: 30, price: 0, room: true },
  ] },
  massage: { label: 'עיסוי', cancelHours: 24, roomLabel: 'חדר טיפולים', hours: { days: [0, 1, 2, 3, 4, 5], from: '09:00', to: '21:00', friTo: '14:00' }, services: [
    { name: 'עיסוי שוודי 60 דק׳', min: 60, price: 280, after: 15, room: true }, { name: 'עיסוי רקמות עמוק 90 דק׳', min: 90, price: 380, after: 15, room: true },
  ] },
  trainer: { label: 'מאמן/ת אישי/ת', cancelHours: 12, hours: { days: [0, 1, 2, 3, 4, 5], from: '06:00', to: '21:00', friTo: '13:00' }, services: [
    { name: 'אימון אישי', min: 60, price: 220 }, { name: 'אימון זוגי', min: 60, price: 300 }, { name: 'שיחת התאמה', min: 20, price: 0 },
  ] },
  pilates: { label: 'סטודיו פילאטיס', cancelHours: 12, roomLabel: 'מכשיר רפורמר', hours: { days: [0, 1, 2, 3, 4, 5], from: '07:00', to: '21:00', friTo: '13:00' }, services: [
    { name: 'פילאטיס מכשירים פרטי', min: 55, price: 240, room: true }, { name: 'שיעור ניסיון', min: 55, price: 90, room: true },
  ] },
  court: { label: 'מגרשים (פאדל/טניס)', cancelHours: 24, roomLabel: 'מגרש', hours: { days: [0, 1, 2, 3, 4, 5, 6], from: '07:00', to: '23:00' }, services: [
    { name: 'הזמנת מגרש 60 דק׳', min: 60, price: 160, room: true }, { name: 'הזמנת מגרש 90 דק׳', min: 90, price: 230, room: true },
  ] },
  other: { label: 'אחר', cancelHours: 24, hours: { days: [0, 1, 2, 3, 4], from: '09:00', to: '18:00' }, services: [{ name: 'פגישה', min: 30, price: 0 }] },
};
