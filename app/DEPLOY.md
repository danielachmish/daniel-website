# העלאה לאוויר: הדרך הקצרה (בלי טרמינל)

**1. מסד נתונים: Supabase** (או Neon, אותו דבר)
- supabase.com ← New project ← אזור **Frankfurt (eu-central-1)** ← סיסמה חזקה (לשמור אצלך).
- SQL Editor ← New query ← מדביקים את כל התוכן של `app/deploy/setup.sql` ← Run.
- בסוף מופיעה טבלה עם 4 ערכים: סיסמת המסד, APP_SECRET, DATA_ENCRYPTION_KEY, CRON_SECRET. משאירים את הלשונית פתוחה.
- Connect (למעלה) ← **Transaction pooler** ← מעתיקים את הכתובת. מחליפים בה `postgres.` ב-`beyoman_app.` ואת `[YOUR-PASSWORD]` בערך 1 מהטבלה. זה ה-`DATABASE_URL`.

**2. Vercel**
- vercel.com ← Add New ← Project ← מחברים את GitHub ← בוחרים את `daniel-website`.
- **Root Directory: `app`** (חשוב).
- Environment Variables:

| שם | ערך |
|---|---|
| `DATABASE_URL` | מסעיף 1 |
| `DB_APP_ROLE` | `beyoman_app` |
| `APP_SECRET` | ערך 2 |
| `DATA_ENCRYPTION_KEY` | ערך 3 |
| `CRON_SECRET` | ערך 4 |
| `APP_URL` | בינתיים `https://placeholder.vercel.app`. מעדכנים אחרי הפריסה הראשונה |
| `PILOT_SHOW_CODE_PHONES` | המספר שלך, למשל `0501234567` (קוד הכניסה יוצג במסך עד שיחובר SMS) |

- Deploy. אחרי שזה עולה: Settings ← Git ← **Production Branch** = `ccr-aa011a05-f591z9` (שם נמצא הקוד; האתר הקיים ב-main לא מושפע).
- מעדכנים את `APP_URL` לכתובת שקיבלתם (למשל `https://beyoman.vercel.app`) ← Deployments ← Redeploy.

**3. תזכורות כל דקה (חינם)**
- cron-job.org ← חשבון ← Create cronjob ← כתובת `https://<הכתובת שלך>/api/cron/tick` ← כל דקה ← Advanced ← Headers: `Authorization` = `Bearer <ערך 4>`.
- (ב-Vercel Pro אפשר במקום זה לשנות ב-`vercel.json` ל-`* * * * *`.)

**4. כניסה**
- `<הכתובת>/start`: פותחים עסק עם המספר שהגדרתם ב-`PILOT_SHOW_CODE_PHONES`. הקוד יופיע במסך.
- דף העסק ללקוחות: `<הכתובת>/b/<שם העסק>`.

> בשלב הזה אין שליחת הודעות אמיתית. לקוחות "אמיתיים" לא יוכלו לקבל קוד עד שיחובר ספק SMS.

---

# המדריך המלא

## 1. מסד נתונים
Postgres מנוהל באירופה (מומלץ: Neon, אזור Frankfurt; גם Supabase או RDS מתאימים).
1. יוצרים מסד `beyoman`.
2. יוצרים שני תפקידים:
   ```sql
   CREATE ROLE beyoman_app LOGIN PASSWORD '...' NOBYPASSRLS;   -- האפליקציה, כפופה ל-RLS
   -- התפקיד שנוצר עם המסד משמש כבעלים, להרצת מיגרציות בלבד
   ```
3. מריצים מיגרציות מהמחשב (כולל טריגר שחוסם הפניה בין עסקים): `DATABASE_ADMIN_URL=... DB_APP_ROLE=beyoman_app npm run db:migrate`
4. ב-Neon משתמשים בכתובת ה-pooled (`-pooler`) ל-`DATABASE_URL`.

## 2. פרויקט ב-Vercel
- Root Directory: `app`
- Framework: Next.js (זיהוי אוטומטי)
- Region: `fra1` (קרוב למסד ולישראל)

## 3. משתני סביבה (Production)
| משתנה | ערך |
|---|---|
| `DATABASE_URL` | כתובת התפקיד `beyoman_app` (pooled) |
| `DB_APP_ROLE` | `beyoman_app` |
| `APP_URL` | הכתובת הציבורית, למשל `https://beyoman.co.il` |
| `APP_SECRET`, `DATA_ENCRYPTION_KEY` | `openssl rand -base64 32` לכל אחד. **לא להחליף אחרי עלייה**: ההצפנה והקישורים תלויים בהם |
| `CRON_SECRET` | `openssl rand -hex 24` |
| `OTP_DEV_ECHO` | `0` (או לא להגדיר) |
| `MESSAGING_PROVIDER` | `meta` כשוואטסאפ מאושר; עד אז `mock` |
| `SMS_PROVIDER`, `SMS_API_KEY` | ספק ה-SMS שייבחר |
| `PAYMENTS_PROVIDER` | ספק הסליקה שייבחר; עד אז `mock`. כשמחברים ספק אמיתי חובה לממש אימות חתימה ב-`verifyPaymentCallback` (`src/server/providers/payments.ts`); עד אז ה-webhook דוחה הכל |
| `ANTHROPIC_API_KEY` | מפתח Claude לבוט. בלי מפתח הבוט עובד במצב כללים |
| `BOT_MODEL` | `claude-sonnet-5-5` (זול ומהיר; אפשר לשדרג) |

`DATABASE_ADMIN_URL` לא נדרש ב-Vercel, רק במחשב שמריץ מיגרציות.

## 4. משימות רקע (cron)
`vercel.json` מגדיר קריאה ל-`/api/cron/tick` כל דקה (תזכורות, שליחת הודעות, שחרור תורים זמניים, מילוי חכם). Vercel שולח אוטומטית `Authorization: Bearer $CRON_SECRET`.
- **תוכנית Hobby מריצה cron פעם ביום בלבד.** צריך Vercel Pro, או cron חיצוני (cron-job.org / GitHub Actions) שקורא כל דקה:
  `curl -H "Authorization: Bearer $CRON_SECRET" https://<domain>/api/cron/tick`

## 5. וואטסאפ (Meta Cloud API)
1. אפליקציה ב-Meta for Developers עם WhatsApp, מספר עסקי מאומת ו-Business Verification.
2. Webhook: `https://<domain>/api/webhooks/whatsapp`, Verify Token = הערך של `META_VERIFY_TOKEN`, נרשמים ל-`messages`.
3. משתנים: `META_WA_TOKEN` (System User token קבוע), `META_WA_PHONE_NUMBER_ID`, `META_APP_SECRET` (לאימות חתימה), `META_VERIFY_TOKEN`.
4. תבניות לאישור ב-Meta: קוד אימות, אישור תור, תזכורת עם כפתורים, הצעת מקום פנוי. בלי תבנית מאושרת ההודעה יוצאת ב-SMS.
5. עסק עם מספר וואטסאפ משלו: בעל העסק מזין את המספר וה-Phone Number ID בהגדרות › חיבורים (נשמר כבקשה). צוות dlx מאמת ב-Meta Business Manager שהמספר שייך לעסק ומאשר ב-`/admin`. בלי אישור, אף עסק לא יכול "לתפוס" מספר של אחר.

## 6. שיחות שלא נענו
בהגדרות › חיבורים מופיעה כתובת webhook ייחודית לכל עסק. מגדירים אותה במרכזיה הווירטואלית (או ב-Make/Zapier) עם `caller=<מספר>`.

## 7. אחרי העלייה
- נכנסים עם מספר הטלפון, ומסמנים את המשתמש כמנהל פלטפורמה:
  `UPDATE users SET is_platform_admin=true WHERE phone='+9725XXXXXXXX';`
- בודקים: `/b/<slug>` נטען, קוד אימות מגיע, תור נקבע, תזכורת יוצאת (`/admin` מציג את העסקים).
- דומיין: Vercel › Domains. HTTPS אוטומטי.
