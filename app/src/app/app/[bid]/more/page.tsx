'use client';
import Link from 'next/link';
import { useBiz, PageHead } from '@/components/biz';

export default function More() {
  const { bid, isAdmin, isFront, cat, pulse } = useBiz();
  const owner = cat.me.role === 'owner';
  const s = (k: string) => `/app/${bid}/more/settings/${k}`;
  const groups: [string, [string, string, string?][]][] = [
    ['עבודה', [
      ...(isFront ? [[`/app/${bid}/more/fill`, 'מקומות פנויים והמתנה', pulse?.openSlots ? `${pulse.openSlots} פתוחים` : 'מילוי חכם, רשימת המתנה, שיחות שלא נענו'] as [string, string, string]] : []),
      ...(isAdmin ? [[`/app/${bid}/more/reports`, 'דוחות', 'הכנסות, אי-הגעות, ניצולת, כמה המערכת החזירה'] as [string, string, string]] : []),
    ]],
    ['העסק', isAdmin ? [
      [s('services'), 'שירותים ומחירים'], [s('team'), 'צוות והרשאות'], [s('hours'), 'שעות פעילות וחופשות'], [s('policies'), 'כללי הזמנה, ביטול ומקדמה'],
      [s('bot'), 'בוט וואטסאפ ומידע לבוט'], [s('branding'), 'לוגו, צבעים ואפליקציה'], [s('page'), 'דף העסק ושיתוף'],
    ] : [[s('hours'), 'השעות שלי']]],
    ['מערכת', [
      ...(isAdmin ? [[s('integrations'), 'חיבורים', 'וואטסאפ, חשבוניות, שיחות שלא נענו, יומן גוגל'] as [string, string, string], [s('data'), 'ייבוא וייצוא'] as [string, string]] : []),
      ...(owner ? [[s('audit'), 'יומן פעולות'] as [string, string], [s('subscription'), 'מנוי'] as [string, string]] : []),
      ['/app', 'החלפת עסק / התנתקות'],
    ]],
  ];
  return (
    <main className="page">
      <PageHead title="עוד" sub={cat.business.name} />
      {groups.filter(([, l]) => l.length).map(([g, list]) => (
        <section key={g} className="mt24"><h2 className="mu small" style={{ fontSize: 14, fontWeight: 400 }}>{g}</h2>
          <div className="list mt8">{list.map(([href, t, sub]) => <Link key={href} className="item" href={href}><div className="w"><span>{t}</span>{sub && <small>{sub}</small>}</div><span className="mu">←</span></Link>)}</div>
        </section>
      ))}
    </main>
  );
}
