import Link from 'next/link';
import { Aura } from '@/components/ui';

export default function Home() {
  return (
    <main className="page">
      <Aura />
      <div style={{ position: 'relative' }}>
        <p className="mu small" style={{ letterSpacing: '.08em' }}>ביומן · by dlx</p>
        <h1 className="mt24" style={{ fontSize: 44 }}>היומן מתמלא.<br />את/ה עובד/ת.</h1>
        <p className="mu mt16" style={{ fontSize: 18 }}>תורים, תזכורות ווואטסאפ חכם שעונה ללקוחות בשבילך — ומקום שהתפנה מתמלא לבד תוך דקות.</p>
        <div className="col mt40">
          <Link href="/start" className="btn accent block">פתיחת עסק — 6 חודשים חינם</Link>
          <Link href="/login" className="btn block">כניסה</Link>
        </div>
        <div className="list mt40">
          {[
            ['וואטסאפ שעונה', 'הלקוחות קובעים, מזיזים ומבטלים בהודעה. בעברית, ערבית, אנגלית ורוסית.'],
            ['מקום שהתפנה מתמלא', 'ביטול? המערכת מציעה את השעה לממתינים ולמי שרוצה להקדים. הראשון שמאשר מקבל.'],
            ['פחות "לא הגיע"', 'תזכורות עם כפתור "מגיע/ה", ומקדמה רק כשצריך.'],
            ['אפליקציה עם הלוגו שלך', 'הלקוחות מתקינים את העסק שלך למסך הבית: השם שלך, הצבעים שלך.'],
            ['שומר שבת', 'לא נשלחות הודעות בשבת ובחג, וזמני כניסה ויציאה לפי העיר.'],
          ].map(([t, d]) => <div key={t}><h2 style={{ fontSize: 18 }}>{t}</h2><p className="mu small">{d}</p></div>)}
        </div>
        <p className="hint mt40">בלי כרטיס אשראי. ייצוא מלא של הנתונים בכל רגע.</p>
      </div>
    </main>
  );
}
