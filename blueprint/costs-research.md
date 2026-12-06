# מחקר עלויות תפעול – SaaS ישראלי לזימון תורים

תאריך בדיקה לכל המקורות: **2026-12-06**. מחירים בדולר אלא אם צוין אחרת, לפני מע"מ.
שער המרה להערכות בלבד: כ-3.6 ₪ לדולר (בערך / לא אומת).

## 1. WhatsApp Business Platform (Meta Cloud API) – ישראל (+972)

| קטגוריה | מחיר להודעה שנמסרה | הערות | מקור |
|---|---|---|---|
| Marketing | $0.0353 | ללא הנחת נפח | [useinvent](https://www.useinvent.com/whatsapp-pricing/israel) (בערך / לא אומת מול כרטיס התעריפים הרשמי של Meta) |
| Utility | $0.0053 | הנחות נפח עד 25% ($0.0040) | שם (בערך / לא אומת) |
| Authentication | $0.0053 | הנחות נפח עד 25% | שם (בערך / לא אומת) |
| Service (תשובה חופשית בחלון 24 ש') | $0.0053 | 1,000 הודעות חינם בחודש לכל מספר טלפון עסקי | [Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing) + useinvent |
| הודעות נכנסות מהלקוח | חינם | | [Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing) |
| Free Entry Point (מודעת Click-to-WhatsApp) | חינם עד 7 ימים | רק כשהמשתמש הגיע ממודעה, במובייל | שם |
| BSP | $0 בחיבור ישיר ל-Cloud API | BSP (Twilio, 360dialog וכו') מוסיף עמלה משלו – בערך / לא אומת | – |

- **שינוי מהותי מ-1.10.2026 (אומת ב-Meta):** הודעות Service והודעות Utility בתוך חלון 24 השעות **כבר לא חינמיות**. נשארו 1,000 הודעות Service חינם בחודש לכל מספר. שינויי תעריפים נוספים צפויים ב-1.1.2027.
- הערכה לתור אחד: אישור + תזכורת (2 × Utility) ≈ $0.011 (כ-4 אגורות). שיחת בוט של 10 הודעות יוצאות מעבר ל-1,000 החינמיות ≈ $0.053 (כ-19 אגורות).

## 2. SMS בישראל

| ספק | מחיר להודעה | ב-₪ (בערך) | מקור |
|---|---|---|---|
| Twilio | $0.2575 לסגמנט (+ עמלות מפעיל) | כ-0.93 ₪ | [Twilio](https://www.twilio.com/en-us/sms/pricing/il) |
| Plivo | $0.18–$0.49 לפי מפעיל (Partner $0.19, Cellcom $0.30) | 0.65–1.78 ₪ | [Plivo](https://www.plivo.com/sms/pricing/il/) |
| Vonage | לא נבדק (הדף חסום) | – | בערך / לא אומת |
| 019 SMS / InforU (ספקים מקומיים) | לא מפורסם, לפי הצעת מחיר | בערך 5–15 אגורות בחבילות גדולות | בערך / לא אומת – [019sms](https://www.019sms.co.il/), [InforU](https://www.inforu.co.il/) |

- ספקים בינלאומיים יקרים פי 5–10 מספקים מקומיים; לישראל עדיף ספק מקומי. נדרשת הצעת מחיר בכתב.

## 3. סליקה ישראלית (מודל פלטפורמה / תתי-סוחרים)

| ספק | עמלות | J5 (תפיסת מסגרת) | טוקן | Bit / Apple Pay | פלטפורמה / תתי-סוחרים | מקור |
|---|---|---|---|---|---|---|
| Grow (משולם) | 0.95%–1.6% + 1.2 ₪ לעסקה; Bit +0.3%; ללא דמי חודש במסלולי Best/Extra (דרך מורנינג) | לא אומת | כן (createTransactionWithToken) | Bit כן, Apple Pay כן | כן – תוכנית Platform/SI עם עמלת פלטפורמה לעסקה (companyCommission) | [עמלות](https://www.greeninvoice.co.il/market/clearing/meshulam), [פלטפורמות](https://developers.grow.business/reference/api-guidelines-for-platforms-system-integrators) |
| Cardcom | לא מפורסם (לפי הצעה); זיכוי 7.90 ₪, הכחשה 19.90/49 ₪ | כנראה כן (Operation=SuspendedDeal) – לא אומת מול תיעוד רשמי | כן (CreateTokenOnly) | בערך / לא אומת | בערך / לא אומת | [השוואה](https://quasa.io/he/media/payplus-av-cardcom-htst-hmkhyr-qvbt-yvtr-mhmlh-hmpvrsmt), [skill צד ג'](https://skillselion.com/skills/skills-il/tax-and-finance/cardcom-payment-gateway) |
| Tranzila | לא מפורסם | לא אומת | בערך / לא אומת | Bit, Apple Pay, Google Pay כן (Wix) | לא אומת | [Wix](https://support.wix.com/he/article/חיבור-טרנזילה-כחברת-סליקה) |
| Hyp (CreditGuard) | לא מפורסם | **כן** – J5=True, ואז J4 ב-API; חלון בערך 5 ימים | כן (getToken) | Apple Pay כן (מסמך CG) | לא אומת | [Hyp](https://developers.hyp.co.il/pay/advanced-features/two-phase-commits) |
| PayPlus | לא מפורסם (לפי הצעה) | **כן** – charge_method=2 (Approval J5); דורש אישור מחברת האשראי | כן | Bit, Apple Pay כן | לא אומת | [PayPlus](https://docs.payplus.co.il/reference/website-or-app) |

- לפיקדון (deposit) עם J5: לבדוק עם הספק את משך ההחזקה (בדרך כלל כמה ימים) – לתורים רחוקים עדיף טוקן + חיוב מאוחר.

## 4. API לחשבוניות + מספר הקצאה

| מערכת | API | עלות חודשית | מקור |
|---|---|---|---|
| מורנינג (חשבונית ירוקה) | כן, ממסלול Best | Best 45 ₪ (שנתי) / 54 ₪ (חודשי); Extra 74/89 ₪; Prime 129/155 ₪ | [מחירון](https://www.greeninvoice.co.il/pricing), [API](https://www.greeninvoice.co.il/api-docs/) |
| iCount | כן (כלול בחבילה המלאה) | לא מפורסם בבירור | [features](https://icount.net/features) – בערך / לא אומת |
| EZcount | כן | "החל מ-17 ₪" | [financa](https://financa.co.il/חשבונית-ירוקה-ביקורת/) – בערך / לא אומת |
| רווחית | כן (כולל טוקנים ו-J5) | לא נמצא | [Rivhit API](https://rivhit-api.readme.io/docs/create-credit-card-token) – מחיר לא אומת |

| מספר הקצאה – סף (לפני מע"מ) | בתוקף מ- | מקור |
|---|---|---|
| 10,000 ₪ | 1.1.2026 | [לשכת המסחר](https://www.chamber.org.il/serviceslobby/finance/1429/162557/) |
| 5,000 ₪ | 1.6.2026 | שם; [gov.il](https://www.gov.il/he/service/request-assignment-number-for-tax-invoice) |

- רלוונטי רק לחשבונית מס לעוסק שמנכה מע"מ תשומות. תורים רגילים (מתחת ל-5,000 ₪, ללקוח פרטי) לרוב לא דורשים. ספק החשבוניות מבקש את המספר אוטומטית.

## 5. אחסון (Next.js + PostgreSQL)

| שירות | מסלול חינם | מסלול בתשלום הכי זול | מקור |
|---|---|---|---|
| Railway | ניסיון: $5 חד-פעמי ל-30 יום, ואז Free עם $5 בחודש (מוגבל) | Hobby $5 לחודש (כולל $5 שימוש); Pro $20 | [Railway](https://railway.com/pricing) |
| Render | שירות ווב **נרדם אחרי 15 דק'**; Postgres חינם **פג אחרי 30 יום** | ווב $7, Postgres $6–$19; Pro workspace $25 | [pricing](https://render.com/pricing), [free](https://render.com/docs/free) |
| Fly.io | $5 בחודש אחרי הוספת כרטיס | VM 512MB $3.69, 1GB $6.70; Managed Postgres מ-$4 (נרדם אחרי 15 דק') | [Fly](https://docs.fly.io/about/pricing) |
| Supabase | **מושהה אחרי שבוע ללא פעילות**, 500MB | Pro $25 (כולל $10 compute) | [Supabase](https://supabase.com/pricing) |
| Neon | נרדם אחרי 5 דק' (cold start), 0.5–1GB | Launch: לפי שימוש, $0.106/CU-hour + $0.35/GB | [Neon](https://neon.com/pricing) |
| Vercel | Hobby: מוגבל, אי אפשר לקנות שימוש נוסף | Pro $20 למושב (כולל $20 קרדיט) | [Vercel](https://vercel.com/pricing) |

- שילוב זול לייצור: Vercel Pro ($20) + Neon/Supabase (בערך $5–$25), או Railway Hobby (בערך $5–$15 הכל במקום אחד). השימוש בפועל לא אומת.

## 6. חנויות אפליקציות

| חנות | עלות | מקור |
|---|---|---|
| Apple Developer Program | $99 לשנה (מוצג במטבע מקומי בהרשמה) | [Apple](https://developer.apple.com/support/enrollment/) |
| Google Play Console | $25 חד-פעמי | [Google](https://support.google.com/googleplay/android-developer/answer/6112435?hl=en) |

## 7. עלות LLM לשיחת בוט (Claude)

| מודל | קלט / 1M | פלט / 1M | קריאה מ-cache / 1M | מקור |
|---|---|---|---|---|
| Claude Haiku 5.5 (פרומפט עד 100K) | $0.10 | $0.50 | $0.01 | [Anthropic](https://platform.claude.com/docs/en/about-claude/pricing) |
| Claude Haiku 4.5 | $1.00 | $5.00 | $0.10 | שם |

**הערכה לשיחת הזמנה של 10 תורות** (בערך / לא אומת): כ-15 קריאות API (כולל קריאות כלים, למשל בדיקת זמינות). בכל קריאה כ-4,000 טוקני קלט (system + כלים + היסטוריה) ובערך 150–400 טוקני פלט (כולל חשיבה).
- Haiku 5.5: קלט 60K × $0.10 ≈ $0.006 + פלט כ-4K × $0.50 ≈ $0.002 → **כ-$0.008 לשיחה (כ-3 אגורות)**. עם prompt caching: בערך $0.003.
- Haiku 4.5: באותה הערכה **כ-$0.08 לשיחה** (כ-29 אגורות).
- המסקנה: עלות ה-LLM נמוכה מעלות הודעות ה-WhatsApp (Service) באותה שיחה.
