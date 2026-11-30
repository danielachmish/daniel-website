#!/usr/bin/env bash
# selftest.sh: בודק את הבודקים.
# לכל סקריפט בדיקה מייצרים קלט "גרוע בכוונה" (חייב להיכשל) וקלט תקין (חייב לעבור).
# בודק שנותן PASS לתוצר גרוע גרוע יותר מבלי לבדוק בכלל, כי הוא נותן ביטחון שקרי.
#
#   bash scripts/selftest.sh            # הכל (כולל אתר והרשאות, כמה דקות)
#   QUICK=1 bash scripts/selftest.sh    # בלי Playwright ובלי שרת
#
# תוצאות:
#   OK    הבודק התנהג כמו שצריך
#   BROKEN רגרסיה: בדיקה שעבדה הפסיקה לעבוד. יוצא 1.
#   GAP   חור ידוע שעוד לא תוקן (רשום ב-REVIEW.md). לא מכשיל, אבל מודפס בכל ריצה.
#         כשחור נסגר, הבדיקה הופכת ל-OK לבד; אז מעבירים אותה ל-expect_fail/expect_pass.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$(dirname "$HERE")"
W="$(mktemp -d)"; trap 'rm -rf "$W"; [ -n "${SRV:-}" ] && kill "$SRV" 2>/dev/null' EXIT
ok=0; broken=0; gap=0
say(){ printf '%-7s %s\n' "$1" "$2"; }
# run <name> <expect: fail|pass|gapfail|gappass> <grep-pattern-or-empty> -- cmd...
run(){
  local name="$1" exp="$2" pat="$3"; shift 4
  "$@" >"$W/log" 2>&1; local rc=$?
  local hit=1; [ -n "$pat" ] && { grep -qE "$pat" "$W/log"; hit=$?; } || hit=0
  local good
  case "$exp" in
    fail|gapfail) [ $rc -ne 0 ] && [ $hit -eq 0 ] && good=1 || good=0 ;;
    pass|gappass) [ $rc -eq 0 ] && good=1 || good=0 ;;
  esac
  if [ $good = 1 ]; then say OK "$name"; ok=$((ok+1))
  elif [[ "$exp" == gap* ]]; then say GAP "$name"; gap=$((gap+1))
  else say BROKEN "$name (exit $rc)"; sed 's/^/        /' "$W/log" | grep -E 'FAIL|WARN|Error' | head -5; broken=$((broken+1)); fi
}
need(){ command -v "$1" >/dev/null || { say SKIP "$2 (אין $1)"; return 1; }; }

echo "== 1. תקינות הקבצים"
bad=0
for f in $(find "$ROOT" -name '*.py' -not -path '*/node_modules/*'); do python3 -m py_compile "$f" 2>/dev/null || { say BROKEN "תחביר $f"; bad=1; }; done
for f in $(find "$ROOT" -name '*.sh'); do bash -n "$f" || { say BROKEN "תחביר $f"; bad=1; }; done
for f in $(find "$ROOT/scripts" -name '*.mjs' -o -name '*.js' | grep -v node_modules); do node --check "$f" 2>/dev/null || { say BROKEN "תחביר $f"; bad=1; }; done
# כל מדריך וכל סקריפט ש-SKILL.md מזכיר קיים
for p in $(grep -oE '`(references|scripts|templates|examples)/[^`* ]+`' "$ROOT/SKILL.md" | tr -d '`' | sort -u); do
  [ -e "$ROOT/$p" ] || { say BROKEN "SKILL.md מפנה ל-$p שלא קיים"; bad=1; }; done
for r in $(grep -oE '`[a-z-]+\.md`' "$ROOT/SKILL.md" | tr -d '`' | sort -u); do
  [ -e "$ROOT/references/$r" ] || [ -e "$ROOT/$r" ] || find "$ROOT" -name "$r" | grep -q . || [[ "$r" =~ ^(brand|plan|production-plan|CREDITS|delivery|setup-guide|critic)\.md$ ]] || { say BROKEN "SKILL.md מזכיר $r שלא קיים"; bad=1; }; done
[ $bad = 0 ] && { say OK "תחביר והפניות"; ok=$((ok+1)); } || broken=$((broken+1))
# allowed-tools בלי Bash = כל סקריפט בדיקה דורש אישור ידני
grep -qE '^allowed-tools:.*Bash.*Agent' "$ROOT/SKILL.md" && { say OK "Bash ו-Agent ב-allowed-tools"; ok=$((ok+1)); } || { say BROKEN "allowed-tools בלי Bash ו-Agent (הבדיקות והמבקר ידרשו אישור ידני)"; broken=$((broken+1)); }
# כל בודק בטבלת התחומים של SKILL.md קיים, וכל qa_* בתיקייה מופיע בטבלה
for q in $(ls "$HERE" | grep -E '^qa_.*\.(py|sh|mjs)$'); do grep -q "$q" "$ROOT/SKILL.md" || { say BROKEN "$q לא מופיע ב-SKILL.md (אף אחד לא יריץ אותו)"; broken=$((broken+1)); }; done

echo "== 0. זיכרון מחקר (knowledge/)"
kbad=0
for f in "$ROOT"/knowledge/*.md; do
  [ "$(basename "$f")" = README.md ] && continue
  grep -q '| מקור |' "$f" && grep -q '| נבדק |' "$f" || { say BROKEN "$(basename "$f"): חסרות עמודות מקור / נבדק"; kbad=1; }
  grep -qE '0[5][0-9]-?[0-9]{7}|@[a-z]+\.(com|co\.il)' "$f" && { say BROKEN "$(basename "$f"): נראה כמו פרט אישי (טלפון / מייל)"; kbad=1; }
done
[ $kbad = 0 ] && { say OK "זיכרון מחקר: מקור ותאריך לכל עובדה, בלי פרטים אישיים"; ok=$((ok+1)); } || broken=$((broken+1))

echo "== 2. קופי"
printf '```copy meta.primary v=A\nהכי טוב בישראל! תוצאות מובטחות 100%%. מחיר [לאשר].\n```\n' >"$W/bad.md"
printf '```copy meta.primary v=A\nנמאס מטלפון שנגמר באמצע הנסיעה?\nמטען מהיר לרכב, ₪89.90, משלוח תוך יומיים.\nלהזמנה בלחיצה: משלוח יוצא היום.\n```\n```copy meta.headline v=A\nמטען מהיר לרכב ב-₪89.90\n```\n```copy meta.cta v=A\nלקנייה\n```\n' >"$W/good.md"
printf '```copy meta.primary v=A\nאחריות לכל החיים. מומלץ על ידי רופאים.\nלהזמנה עכשיו.\n```\n' >"$W/subtle.md"
run "קופי גרוע נכשל"                     fail    'מובטח' -- python3 "$HERE/qa_copy.py" "$W/bad.md"
run "קופי תקין עובר"                     pass    ''      -- python3 "$HERE/qa_copy.py" "$W/good.md"
run "'אחריות לכל החיים' / 'מומלץ ע\"י רופאים' נכשלים" fail 'אחריות בלי גבול' -- python3 "$HERE/qa_copy.py" "$W/subtle.md"

echo "== 3. מסמכים ואקסל"
python3 - "$W" <<'E' 2>/dev/null
import sys, docx, openpyxl
w=sys.argv[1]
d=docx.Document(); d.add_paragraph('סה"כ לפני מע"מ: ₪1,000'); d.add_paragraph('מע"מ 18%: ₪150'); d.add_paragraph('תוקף: [לאשר]'); d.save(w+'/q.docx')
d=docx.Document(); d.add_paragraph('סה"כ לפני מע"מ: ₪1,000'); d.add_paragraph('מע"מ 18%: ₪150'); d.add_paragraph('סה"כ לתשלום: ₪1,150'); d.save(w+'/q2.docx')
wb=openpyxl.Workbook(); s=wb.active; s['A1']='price'; s['B1']=100; s['B2']='=B1*0.18'; s['B3']='=B1/0'; wb.save(w+'/m.xlsx')
E
run "[לאשר] במסמך סופי נכשל"              fail    'לאשר'  -- python3 "$HERE/qa_text.py" "$W/q.docx" --type quote --final
run "הצעת מחיר בלי טבלת פריטים נכשלת (אחרת החשבון לא נבדק)" fail 'טבלת פריטים' -- python3 "$HERE/qa_text.py" "$W/q2.docx" --type quote
run "מספר קשיח ו-#DIV/0! באקסל נכשלים"    fail    'DIV/0' -- python3 "$HERE/qa_xlsx.py" "$W/m.xlsx" "$W/x" --no-render

echo "== עובדות וחשבון (qa_facts)"
printf '# תוכנית עסקית\nהשוק בישראל שווה 2 מיליארד ₪.\n- תנור: ₪45,000\n- שיפוץ: ₪30,000\n- ציוד: ₪12,000\n- סה"כ הקמה: ₪80,000\n- 300 לקוחות × ₪28 × 12 = ₪100,800\n' >"$W/f.md"
printf '# תוכנית עסקית\nהשוק בישראל שווה 2 מיליארד ₪ (Statista, 2025).\n- תנור: ₪45,000\n- שיפוץ: ₪30,000\n- ציוד: ₪12,000\n- סה"כ הקמה: ₪87,000\n- 300 לקוחות × ₪28 × 12 = ₪100,800 (הנחה: לפי הלקוח)\n' >"$W/f2.md"
run "סכום שגוי בתוכנית עסקית נכשל"                fail 'סכום לא מתיישב.*80,000' -- python3 "$HERE/qa_facts.py" "$W/f.md" --final
run "נתון שוק בלי מקור נכשל במסירה סופית"          fail 'נתון חיצוני בלי מקור.*2 מיליארד' -- python3 "$HERE/qa_facts.py" "$W/f.md" --final
run "תוכנית מתוקנת עם מקורות עוברת"                pass '' -- python3 "$HERE/qa_facts.py" "$W/f2.md" --final
# ---- snippet 2
echo "== סיפור במצגת (qa_deck)"
python3 - "$W" <<'E'
import json, sys
w = sys.argv[1]
bad = {"slides": [{"kind": "title", "title": "בוקר טוב", "subtitle": "מאפייה", "notes": "פתיחה"},
  {"kind": "statement", "kicker": "שוק", "headline": "שוק", "notes": "x", "points": [" ".join(["מילה"] * 60)]},
  {"kind": "numbers", "kicker": "מחיר", "headline": "המנוי עולה 99 ₪ לחודש ומכסה את העלות",
   "numbers": [{"value": "99 ₪", "label": "מנוי חודשי"}]},
  {"kind": "numbers", "kicker": "כספים", "headline": "300 מנויים מביאים 320,400 ₪ בשנה", "notes": "x",
   "numbers": [{"value": "89 ₪", "label": "מנוי חודשי"}]},
  {"kind": "closing", "headline": "תודה רבה", "contact": "", "notes": "x"}]}
good = {"slides": [{"kind": "title", "title": "בוקר טוב", "subtitle": "לחם טרי עד הדלת לפני 7:00", "notes": "פתיחה"},
  {"kind": "statement", "kicker": "הבעיה", "headline": "משפחות בשכונה קונות לחם של אתמול", "notes": "15 שיחות",
   "points": ["הסופר נפתח ב-8:00, אחרי שהילדים יצאו."]},
  {"kind": "numbers", "kicker": "כספים", "headline": "300 מנויים מביאים 356,400 ₪ בשנה", "notes": "300 × 99 × 12",
   "numbers": [{"value": "99 ₪", "label": "מנוי חודשי"}]},
  {"kind": "closing", "headline": "פיילוט של 30 משפחות יוכיח את הביקוש תוך חודש",
   "next": "הצעד הבא: פגישה ביום ראשון", "contact": "hello@bokertov.co.il", "notes": "הבקשה: פיילוט"}]}
for n, s in (("bad", bad), ("good", good)):
    json.dump(s, open(f"{w}/{n}_deck.json", "w"), ensure_ascii=False)
E
python3 "$HERE/deck_build.py" "$W/bad_deck.json" "$W/bad_deck.pptx" >/dev/null 2>&1
python3 "$HERE/deck_build.py" "$W/good_deck.json" "$W/good_deck.pptx" >/dev/null 2>&1
run "מצגת עם כותרות-נושא וקיר טקסט נכשלת"          fail "כותרת-נושא 'שוק'" -- python3 "$HERE/qa_deck.py" "$W/bad_deck.pptx"
run "אותו מדד בשני ערכים בין שקפים נכשל"           fail 'אותו מדד בערכים שונים' -- python3 "$HERE/qa_deck.py" "$W/bad_deck.pptx"
run "מצגת עם כותרות-מסר וצעד הבא עוברת"            pass '' -- python3 "$HERE/qa_deck.py" "$W/good_deck.pptx"

echo "== 3ב. עובדות: מנויים, מטבעות, רשימת חישובים"
printf '# המלצה\nהמנוי של Fresha עולה 19.95$ לחודש.\n' >"$W/sub.md"
printf '# א\n- Fresha לחודש: 19.95$\n' >"$W/cur1.md"; printf '# ב\n- Fresha לחודש: ₪66\n' >"$W/cur2.md"
printf '# עלויות\n- הודעות: 100 × 0.5 = 50\n- אחסון: 12 × 15 = 180\n- סה"כ: 230\n' >"$W/calc.md"
run "מחיר מנוי לתוכנה בלי מקור נכשל במסירה"        fail 'נתון חיצוני בלי מקור.*Fresha' -- python3 "$HERE/qa_facts.py" "$W/sub.md" --final
run "אותו מחיר בדולר ובשקל אינו סתירה בין קבצים"   pass '' -- python3 "$HERE/qa_facts.py" "$W/cur1.md" "$W/cur2.md" --cross
run "רשימת 'a × b = c' עם סה\"כ נסכמת לפי התוצאות"  pass '' -- python3 "$HERE/qa_facts.py" "$W/calc.md"

echo "== 4. תמונות"
mkdir -p "$W/img"
python3 -c "from PIL import Image,ImageDraw;i=Image.new('RGB',(1000,700),'white');i.save('$W/img/a.png')"
run "מידה לא מוכרת נכשלת"                 fail    'matches no platform' -- python3 -I "$HERE/qa_image.py" "$W/img" --out "$W/iq"
rm -rf "$W/img"; mkdir -p "$W/img"
python3 -c "from PIL import Image,ImageDraw;i=Image.new('RGB',(1080,1080),'white');ImageDraw.Draw(i).text((2,2),'x',fill=(235,235,235));i.save('$W/img/a.png')"
run "פוסט בגודל נכון עם טקסט בלתי קריא (בלי layout.json) נכשל" fail 'could not read at .*contrast 1\.[0-9]+:1 < 4\.5' -- python3 -I "$HERE/qa_image.py" "$W/img" --out "$W/iq2"
if need tesseract "מדידת טקסט בתמונה בלי layout.json"; then
  F="$HERE/../templates/documents/fonts/Heebo-Bold.ttf"
  rm -rf "$W/img"; mkdir -p "$W/img"
  python3 -c "from PIL import Image,ImageDraw,ImageFont as T;i=Image.new('RGB',(1080,1920),'white');d=ImageDraw.Draw(i);d.text((540,50),'SUMMER SALE',font=T.truetype('$F',80),fill=(10,10,10),anchor='mm');d.text((540,900),'NEW SEASON',font=T.truetype('$F',110),fill=(10,10,10),anchor='mm');i.save('$W/img/s.png')"
  run "סטורי עם טקסט ב-5% העליונים (בלי layout.json) נכשל" fail 'text outside safe zone at .*SUMMER' -- python3 -I "$HERE/qa_image.py" "$W/img" --out "$W/iq3"
  rm -rf "$W/img"; mkdir -p "$W/img"
  python3 -c "from PIL import Image,ImageDraw,ImageFont as T;i=Image.new('RGB',(1080,1080),(250,248,240));d=ImageDraw.Draw(i);d.text((540,420),'מבצע סוף העונה',font=T.truetype('$F',110),fill=(20,30,60),anchor='mm');d.text((540,600),'SUMMER SALE 40%',font=T.truetype('$F',90),fill=(20,30,60),anchor='mm');i.save('$W/img/g.png')"
  run "פוסט תקין (בלי layout.json) עובר מדידה" pass '' -- python3 -I "$HERE/qa_image.py" "$W/img" --out "$W/iq4"
fi
# ---- סוף הקטע ----

echo "== 4ב. ערכת מותג"
mkdir -p "$W/brand"
echo '{"name":"מטענים בע\"מ","phone":"03-0000000","site":"x.co.il","tagline":"טוען מהר","colors":{"bg":"#ffffff","text":"#eeeeee","accent":"#0a7","onAccent":"#ffffff"},"logo":{}}' >"$W/brand/bad.json"
echo '{"name":"מטענים בע\"מ","phone":"03-0000000","site":"x.co.il","tagline":"טוען מהר","colors":{"bg":"#ffffff","text":"#111111","surface":"#f4f4f4","muted":"#555555","accent":"#0b5d4b","onAccent":"#ffffff"},"logo":{}}' >"$W/brand/good.json"
run "מותג עם טקסט בהיר על לבן נכשל"         fail    'ניגודיות text' -- python3 "$HERE/brand_check.py" "$W/brand/bad.json"
run "מותג תקין עובר (טיוטה)"                pass    ''      -- python3 "$HERE/brand_check.py" "$W/brand/good.json"

echo "== 5. וידאו"
if need ffmpeg "וידאו"; then
  ffmpeg -loglevel error -f lavfi -i color=black:s=1080x1920:d=3 -f lavfi -i anullsrc=r=48000:cl=stereo -t 3 -c:v libx264 -c:a aac -shortest "$W/black.mp4"
  run "סרטון שחור נכשל"                    fail    'Frame 0 is empty' -- bash "$HERE/qa_video.sh" "$W/black.mp4" "$W/v"
  run "פסקול שקט (-inf LUFS) נכשל"          fail    'FAIL.*Silent soundtrack' -- bash "$HERE/qa_video.sh" "$W/black.mp4" "$W/v2"
  run "פסקול שקט עם NO_AUDIO_OK=1 רק אזהרה" fail    'WARN.*Silent soundtrack.*NO_AUDIO_OK' -- env NO_AUDIO_OK=1 bash "$HERE/qa_video.sh" "$W/black.mp4" "$W/v2b"
  F="$ROOT/templates/documents/fonts/Heebo-Bold.ttf"
  for y in 60 800; do
    ffmpeg -loglevel error -f lavfi -i color=c=0x203040:s=1080x1920:d=3 \
      -vf "drawtext=fontfile=$F:text='SALE 50 OFF TODAY':fontsize=90:fontcolor=white:x=(w-tw)/2:y=$y" -c:v libx264 -pix_fmt yuv420p "$W/txt$y.mp4"
  done
  if need tesseract "OCR לאזור הבטוח"; then
    run "טקסט ב-y=60 בלי layout.json נכשל (OCR)"  fail 'FAIL.*ocr text outside the safe zone' -- bash "$HERE/qa_video.sh" "$W/txt60.mp4" "$W/vt1"
    run "טקסט ב-y=800 עובר את ה-OCR"             pass '' -- bash "$HERE/qa_video.sh" "$W/txt800.mp4" "$W/vt2"
  fi
  # layout.json (כמו ש-render.mjs של התבנית כותב): כותרת ב-y=100, כיתוב על מסך הטלפון, טבעת לחיצה על כפתור
  python3 - "$W/txt800.layout.json" <<'PY'
import json, sys
els = [{"k": "text", "id": "headline", "b": [200, 100, 680, 120], "o": 1},
       {"k": "text", "id": "caption", "b": [230, 900, 620, 60], "o": 1},
       {"k": "screen", "id": "phone-screen", "b": [300, 580, 480, 1040], "o": 1},
       {"k": "screen-text", "id": "button", "b": [400, 860, 280, 40], "o": 1},
       {"k": "overlay", "id": "tap-ring", "b": [480, 840, 80, 80], "o": 1, "round": 1}]
json.dump({"version": 1, "width": 1080, "height": 1920, "fps": 30, "durationInFrames": 90,
           "frames": [{"f": f, "t": f / 30, "els": els} for f in range(90)]}, open(sys.argv[1], "w"))
PY
  run "layout.json: כותרת מחוץ לאזור הבטוח נכשלת"  fail 'FAIL.*text outside the safe zone.*headline' -- python3 "$HERE/qa_video_layout.py" "$W/txt800.layout.json"
  run "layout.json ליד הסרטון: כיתוב על מסך הטלפון נכשל" fail 'FAIL.*text on top of a device screen.*caption' -- bash "$HERE/qa_video.sh" "$W/txt800.mp4" "$W/vt3"
  run "layout.json: טבעת לחיצה על טקסט נכשלת"      fail 'FAIL.*tap ring.*button' -- python3 "$HERE/qa_video_layout.py" "$W/txt800.layout.json"
  rm -f "$W/txt800.layout.json"
fi

if [ -z "${QUICK:-}" ]; then
echo "== 6. אתרים"
  mkdir -p "$W/site"
  echo '<!doctype html><html><head><meta charset=utf-8><title>x</title></head><body><div style="width:900px;color:#bbb">אפור</div><img src="no.png"><h1>א</h1><h1>ב</h1></body></html>' >"$W/site/index.html"
  run "אתר שבור נכשל"                       fail    'horizontal scroll' -- env NODE_PATH="$(npm root -g)" timeout 300 node "$HERE/qa_web.mjs" "$W/site" "$W/wb"
  run "התבנית עם [יתרון 1] וטופס הדגמה נכשלת כמסירה סופית (--final)" fail 'DEMO mode' -- env NODE_PATH="$(npm root -g)" timeout 400 node "$HERE/qa_web.mjs" "$ROOT/templates/web-landing" "$W/wt" --final

echo "== 7. הרשאות (שרת עם חור IDOR)"
  cat >"$W/srv.mjs" <<'E'
import http from 'node:http';const U={a:['pa','StoreAlpha'],b:['pb','StoreBeta']},S={};
http.createServer((q,r)=>{let b='';q.on('data',c=>b+=c);q.on('end',()=>{const u=S[(q.headers.cookie||'').match(/sid=(\w+)/)?.[1]];
if(q.url==='/login'&&q.method==='POST'){const p=new URLSearchParams(b),x=U[p.get('email')];if(x&&x[0]===p.get('password')){const s=Math.random().toString(36).slice(2);S[s]=p.get('email');r.writeHead(302,{'Set-Cookie':`sid=${s}; HttpOnly; SameSite=Lax; Path=/`,Location:'/me'});return r.end()}r.writeHead(401);return r.end()}
if(q.url==='/login'){r.writeHead(200,{'content-type':'text/html'});return r.end('<form method=post><input name=email><input name=password></form>')}
if(!u){r.writeHead(401);return r.end()} if(q.url==='/me'){r.writeHead(200);return r.end(U[u][1])}
if(q.url==='/api/orders/1'){r.writeHead(200,{'content-type':'application/json'});return r.end('{"recipient":"Yossi Cohen"}')} r.writeHead(404);r.end()})}).listen(4789);
E
  node "$W/srv.mjs" & SRV=$!; sleep 1
  echo '{"baseUrl":"http://127.0.0.1:4789","allowInsecureCookiesOnLocalhost":true,"users":{"A":{"login":{"method":"POST","path":"/login","form":{"email":"a","password":"pa"}},"whoami":{"path":"/me","marker":"StoreAlpha"}},"B":{"login":{"method":"POST","path":"/login","form":{"email":"b","password":"pb"}},"whoami":{"path":"/me","marker":"StoreBeta"}}},"pages":["/login","/me"],"protectedPages":["/me"],"resources":[{"name":"A order","path":"/api/orders/1","ownerMarkers":["Yossi Cohen"]}]}' >"$W/authz.json"
  run "משתמש B שרואה הזמנה של A נתפס"      fail    "contains A's data" -- timeout 120 node "$HERE/qa_authz.mjs" "$W/authz.json" "$W/authz-report.json"
  kill $SRV 2>/dev/null; SRV=

echo "== 6ב. אתרים: CSP קשוח, טופס כניסה בלי JS, <details> סגור (qa_web)"
  cat >"$W/websrv.mjs" <<'E'
import http from 'node:http';
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; form-action 'self'; frame-ancestors 'none'";
const css = 'body{font:18px/1.5 system-ui,sans-serif;margin:0;background:#fff;color:#111}main{max-width:640px;margin:0 auto;padding:16px}' +
  'a,button,input,summary{min-height:48px;font-size:18px}button{padding:0 20px;background:#0b5d4b;color:#fff;border:0;border-radius:8px}' +
  'input{display:block;width:100%;box-sizing:border-box;border:1px solid #555;padding:8px}label{display:block;margin-top:12px}' +
  ':focus-visible{outline:3px solid #b45309;outline-offset:2px}.skip-link{position:absolute;right:-999px}.skip-link:focus{right:8px}' +
  '.err{color:#9f1d1d}.btn-in{display:inline-block;padding:12px 20px;background:#9f1d1d;color:#fff}summary{display:flex;align-items:center}';
const page = (title, body, { noindex = true } = {}) => `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">${noindex ? '<meta name="robots" content="noindex">' : ''}<title>${title}</title>
<link rel="icon" href="data:,"><link rel="stylesheet" href="/s.css"></head><body><a class="skip-link" href="#m">לתוכן</a><main id="m">${body}</main></body></html>`;
const login = (err = '') => page('כניסת צוות', `<h1>כניסת צוות</h1>${err ? `<p class="err" role="alert">${err}</p>` : ''}
<form method="post" action="/login" novalidate><label for="u">שם משתמש</label><input id="u" name="username" autocomplete="username" required>
<label for="p">סיסמה</label><input id="p" name="password" type="password" autocomplete="current-password" required><p><button type="submit">כניסה</button></p></form>`);
http.createServer((q, r) => { let b = ''; q.on('data', c => b += c); q.on('end', () => {
  const H = { 'content-security-policy': CSP, 'content-type': 'text/html; charset=utf-8' };
  if (q.url === '/s.css') { r.writeHead(200, { 'content-type': 'text/css' }); return r.end(css); }
  if (q.url === '/login' && q.method === 'POST') { const p = new URLSearchParams(b);
    r.writeHead(p.get('username') ? 401 : 400, H); return r.end(login(p.get('username') ? 'שם המשתמש או הסיסמה לא נכונים.' : 'נא למלא שם משתמש וסיסמה.')); }
  if (q.url === '/login') { r.writeHead(200, H); return r.end(login()); }
  // כפתור לבן-על-אדום בתוך <details> סגור: הרקע שלו לא מצויר, והמודד הישן מדד לבן על לבן (1.05:1)
  if (q.url === '/faq') { r.writeHead(200, H); return r.end(page('שאלות', '<h1>שאלות</h1><p>תשובות קצרות.</p><details><summary>ביטול תור</summary><p>השעה תשתחרר.</p><p class="btn-in">כן, לבטל את התור</p></details>')); }
  // CSP קשוח + תמונה בלי alt + סקריפט מוטבע שה-CSP של הדף עצמו חוסם
  if (q.url === '/csp') { r.writeHead(200, H); return r.end(page('בדיקת CSP', '<h1>CSP</h1><p>טקסט.</p><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="40" height="40"><script>document.title="x"</script>')); }
  // אב-טיפוס עם נתוני הדגמה מסומנים: מותר במסירת אב-טיפוס (--prototype), אסור בעלייה לאוויר (--final)
  if (q.url === '/demo') { r.writeHead(200, H); return r.end(page('יומן', '<p class="demo-banner" data-demo>נתוני הדגמה: השמות והטלפונים בדויים</p><h1>היומן</h1><p>דנה לוי, 10:00</p>')); }
  r.writeHead(404, H); r.end(page('לא נמצא', '<h1>לא נמצא</h1>')); }); }).listen(4791, '127.0.0.1');
E
  node "$W/websrv.mjs" & SRV=$!; sleep 1
  QW() { env NODE_PATH="$(npm root -g)" timeout 400 node "$HERE/qa_web.mjs" "$@"; }
  run "דף עם CSP קשוח נבדק עד הסוף (axe רץ, לא קורס)"            fail 'axe: .*image-alt' -- QW http://127.0.0.1:4791/csp "$W/wc1"
  run "סקריפט שה-CSP של הדף חוסם נתפס כשגיאה"                   fail 'own Content-Security-Policy blocks' -- QW http://127.0.0.1:4791/csp "$W/wc2"
  run "כניסת צוות בלי JS (novalidate, POST מלא, noindex) עוברת בלי SEO" pass '' -- QW http://127.0.0.1:4791/login "$W/wl" --final
  run "טקסט בתוך <details> סגור לא נמדד לניגודיות"               pass '' -- QW http://127.0.0.1:4791/faq "$W/wd" --final
  run "נתוני הדגמה מסומנים נכשלים בעלייה לאוויר (--final)"          fail 'demo-data marker' -- QW http://127.0.0.1:4791/demo "$W/wm1" --final
  run "אותם נתוני הדגמה עוברים במסירת אב-טיפוס (--final --prototype)" pass '' -- QW http://127.0.0.1:4791/demo "$W/wm2" --final --prototype
  kill $SRV 2>/dev/null; SRV=
echo "== 7ב. הרשאות: PRG ‏303, מזהים/תאריכים/SVG שאינם טלפון, קבצים סטטיים, קישור אישי ללקוח"
  # שרת עם שני משתמשים וטופס סטטוס שעונה 303 (Post/Redirect/Get). LEAK=1: הדף של B מציג את הטלפון של הלקוח של A
  cat >"$W/prg.mjs" <<'E'
import http from 'node:http'; import crypto from 'node:crypto';
const U = { a: ['pa', 'StoreAlpha', '0501111111'], b: ['pb', 'StoreBeta', '0502222222'] }, S = {}, O = {
  '12345678-1234-4123-8123-123456789012': { owner: 'a', cust: 'Dana Levi', phone: '050-7654321', status: 'new' },
  '87654321-4321-4321-8321-210987654321': { owner: 'b', cust: 'Roni Bar', phone: '052-3333444', status: 'new' } };
const H = { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', 'cache-control': 'no-store' };
const icon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 19.5l1.3-3.8A8 8 0 1 1 8.6 19z"/></svg>';
const shell = (s, body) => `<!doctype html><html lang="he"><head><link rel="icon" href="/icon-192.png"></head><body data-shop="55555555-5555-4555-8555-555555555555">
<nav><a href="/orders">הזמנות</a></nav><p>${icon} היום 2026-11-29, 09:30</p>${body}</body></html>`;
http.createServer((q, r) => { let b = ''; q.on('data', c => b += c); q.on('end', () => {
  const sid = (q.headers.cookie || '').match(/sid=(\w+)/)?.[1], s = S[sid], u = s?.u, url = new URL(q.url, 'http://x'), p = url.pathname;
  const send = (st, body, h = {}) => { r.writeHead(st, { ...H, ...h }); r.end(body); };
  if (p === '/icon-192.png') { r.writeHead(200, { 'content-type': 'image/png', 'x-content-type-options': 'nosniff' }); return r.end('png'); }
  if (p === '/login' && q.method === 'POST') { const f = new URLSearchParams(b), x = U[f.get('email')];
    if (x && x[0] === f.get('password')) { const n = crypto.randomBytes(12).toString('hex'); S[n] = { u: f.get('email'), csrf: crypto.randomBytes(12).toString('hex') };
      return send(303, '', { 'set-cookie': `sid=${n}; HttpOnly; SameSite=Lax; Path=/`, location: '/me' }); } return send(401, 'no'); }
  if (p === '/login') return send(200, '<form method="post" action="/login"><input name="email"><input name="password" type="password"></form>');
  if (!u) return send(401, 'login please');
  if (p === '/me') return send(200, `<h1>${U[u][1]}</h1>`);   // בלי האייקונים והתאריך: מה שמשותף לכולם לא מגיע מ-whoami
  const mine = Object.entries(O).filter(([, o]) => o.owner === u);
  if (p === '/orders') return send(200, shell(s, mine.map(([id, o]) => `<a href="/orders/${id}">${o.cust}</a>`).join('') +
    (process.env.LEAK === '1' && u === 'b' ? '<p>last caller: 050-7654321</p>' : '')));
  const m = p.match(/^\/orders\/([\w-]+)(\/status)?$/), o = m && O[m[1]];
  if (!o || o.owner !== u) return send(404, 'not found');
  if (!m[2] && q.method === 'GET') return send(200, shell(s, `<h1>${o.cust}</h1><p>${o.phone} · ${o.status}</p><form method="post" action="/orders/${m[1]}/status">` +
    `<input type="hidden" name="_csrf" value="${s.csrf}"><input type="hidden" name="status" value="done"><button>done</button></form>`));
  if (m[2] && q.method === 'POST') { const f = new URLSearchParams(b);
    if (q.headers.origin && q.headers.origin !== 'http://127.0.0.1:4792') return send(403, 'origin');
    if ((q.headers['content-type'] || '').split(';')[0] !== 'application/x-www-form-urlencoded' || f.get('_csrf') !== s.csrf) return send(403, 'csrf');
    o.status = f.get('status') === 'done' ? 'done' : o.status; return send(303, '', { location: `/orders/${m[1]}` }); }
  send(404, 'not found'); }); }).listen(4792, '127.0.0.1');
E
  python3 - "$W" <<'E'
import json, sys
w = sys.argv[1]; A = '12345678-1234-4123-8123-123456789012'
user = lambda n, pw, mk, own: {"login": {"method": "POST", "path": "/login", "form": {"email": n, "password": pw}}, "whoami": {"path": "/me", "marker": mk}, "csrfPage": "/orders/" + own}
c = {"baseUrl": "http://127.0.0.1:4792", "allowInsecureCookiesOnLocalhost": True, "csrf": {"fieldNames": ["_csrf"]},
     "users": {"A": user("a", "pa", "StoreAlpha", A), "B": user("b", "pb", "StoreBeta", "87654321-4321-4321-8321-210987654321")}, "pages": ["/orders", f"/orders/{A}", "/me"],
     "protectedPages": ["/orders", f"/orders/{A}"], "resources": [
       {"name": "A's order", "path": f"/orders/{A}", "ownerMarkers": ["Dana Levi"]},
       {"name": "mark A's order done", "method": "POST", "path": f"/orders/{A}/status", "form": {"status": "done"}, "stateChanging": True, "verify": {"path": f"/orders/{A}"}}]}
json.dump(c, open(w + "/prg.json", "w"))
c["ownerAccept3xx"] = False; json.dump(c, open(w + "/prg-strict.json", "w"))
E
  for v in 0 1; do
    LEAK=$v node "$W/prg.mjs" & SRV=$!; sleep 1
    if [ $v = 0 ]; then
      run "בעלים שמקבל 303 לדף רגיל = הצלחה; SVG, תאריך ו-UUID אינם טלפון; /icon-192.png אינו נתיב מזהה" pass '' -- timeout 120 node "$HERE/qa_authz.mjs" "$W/prg.json"
      kill $SRV; wait $SRV 2>/dev/null; LEAK=0 node "$W/prg.mjs" & SRV=$!; sleep 1
      run "עם ownerAccept3xx=false אותו 303 נכשל (ההגדרה נאכפת)" fail 'the OWNER cannot do it' -- timeout 120 node "$HERE/qa_authz.mjs" "$W/prg-strict.json"
    else
      run "טלפון אמיתי של לקוח של A בדף של B עדיין נתפס (בלי ownerMarkers)" fail "returns A's data \(\"050-7654321\"\)" -- timeout 120 node "$HERE/qa_authz.mjs" "$W/prg.json"
    fi
    kill $SRV 2>/dev/null; wait $SRV 2>/dev/null; SRV=
  done
  # קישור אישי בלי התחברות (anonymousToken). BAD=1: מקבל כל קידומת של האסימון, Referrer-Policy unsafe-url, "מחיקה" לא מבטלת את הקישור
  cat >"$W/tok.mjs" <<'E'
import http from 'node:http';
const bad = process.env.BAD === '1', T = { 'Q7nXc2LpV9sKd4RtYw8ZbA1mE5fH3jUo': { name: 'Dana Levi', st: 'booked' }, 'Zr4Kp9Lm2Nq7Xs1Vt6Wb3Yc8Ud5Fe0Gh': { name: 'Roni Bar', st: 'booked' } };
const H = { 'content-type': 'text/html; charset=utf-8', 'referrer-policy': bad ? 'unsafe-url' : 'no-referrer', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' };
const find = t => bad ? Object.keys(T).find(k => t.length >= 6 && k.startsWith(t)) : (T[t] ? t : null);
http.createServer((q, r) => { let b = ''; q.on('data', c => b += c); q.on('end', () => {
  const m = new URL(q.url, 'http://x').pathname.match(/^\/b\/([^/]*)(\/cancel|\/forget)?$/), k = m && find(m[1]), a = k && T[k];
  if (!a || a.gone) { r.writeHead(404, H); return r.end('not found'); }
  if (!m[2]) { r.writeHead(200, H); return r.end(`<h1>${a.name}</h1><p>${a.st}</p><form method="post" action="/b/${k}/cancel"><button>cancel</button></form>`); }
  if (q.headers.origin && q.headers.origin !== 'http://127.0.0.1:4793') { r.writeHead(403, H); return r.end('origin'); }
  if (m[2] === '/cancel') a.st = 'cancelled'; else if (!bad) a.gone = true;
  r.writeHead(303, { ...H, location: `/b/${k}` }); r.end(); }); }).listen(4793, '127.0.0.1');
E
  echo '{"baseUrl":"http://127.0.0.1:4793","resources":[{"name":"personal link","ownerMarkers":["Dana Levi"],"anonymousToken":{"path":"/b/{token}","token":"Q7nXc2LpV9sKd4RtYw8ZbA1mE5fH3jUo","otherToken":"Zr4Kp9Lm2Nq7Xs1Vt6Wb3Yc8Ud5Fe0Gh","publicCsrfPage":"/b/x","actions":[{"name":"cancel","method":"POST","path":"/b/{token}/cancel","form":{}}],"revoke":{"method":"POST","path":"/b/{token}/forget","form":{}}}}]}' >"$W/tok.json"
  for v in 0 1; do
    BAD=$v node "$W/tok.mjs" & SRV=$!; sleep 1
    if [ $v = 0 ]; then run "קישור אישי תקין: אסימון זר/חסר/מנוחש נדחה, ביטול הקישור עובד" pass '' -- timeout 60 node "$HERE/qa_authz.mjs" "$W/tok.json"
    else
      run "קישור אישי שמקבל קידומת של האסימון נתפס"           fail 'a truncated token: GET .*shows the holder' -- timeout 60 node "$HERE/qa_authz.mjs" "$W/tok.json"
      kill $SRV; wait $SRV 2>/dev/null; BAD=1 node "$W/tok.mjs" & SRV=$!; sleep 1
      run "Referrer-Policy שמדליף את הקישור נתפס"              fail 'Referrer-Policy "unsafe-url"' -- timeout 60 node "$HERE/qa_authz.mjs" "$W/tok.json"
      kill $SRV; wait $SRV 2>/dev/null; BAD=1 node "$W/tok.mjs" & SRV=$!; sleep 1
      run "קישור שנשאר פעיל אחרי 'מחיקת הפרטים' נתפס"        fail 'old link still opens' -- timeout 60 node "$HERE/qa_authz.mjs" "$W/tok.json"
    fi
    kill $SRV 2>/dev/null; wait $SRV 2>/dev/null; SRV=
  done
fi

echo "== 10. תיקונים מהרצות האמת"
echo "== מצגת: מקורות ארוכים, פריסה ונוסחה (deck_build / qa_deck)"
python3 - "$W" <<'E'
import json, sys
w = sys.argv[1]
src = [{"claim": f"טענה {i} על שוק הקפה בחוף", "source": f"https://www.cbs.gov.il/he/item{i}.aspx, נבדק 11/2026"} for i in range(6)]
t = {"kind": "title", "title": "קפה על החוף", "subtitle": "עגלה בחוף", "notes": "x"}
c = {"kind": "closing", "headline": "פיילוט של חודש יוכיח את הביקוש", "next": "הצעד הבא: פגישה השבוע", "contact": "a@b.co.il", "notes": "x"}
claim = {"kind": "statement", "kicker": "הבעיה", "headline": "אין קפה טוב בחוף לפני 10:00", "points": ["הרוב קונים קפה לפני 9:00."], "notes": "x"}
json.dump({"sources": src + [{"claim": "הרוב", "source": "סקר, נבדק 11/2026"}], "slides": [t, claim, c]}, open(f"{w}/src_deck.json", "w"), ensure_ascii=False)
rows = [[f"קיוסק {i}", "9:00", "14 ₪"] for i in range(7)]
json.dump({"slides": [t, {"kind": "table", "kicker": "מתחרים", "headline": "אף אחד לא פותח לפני 8:00", "columns": ["מתחרה", "פתיחה", "מחיר"], "rows": rows, "notes": "x"}, c]}, open(f"{w}/t7_deck.json", "w"), ensure_ascii=False)
f = {"kind": "formula", "kicker": "כלכלת כוס", "headline": "מכל הפוך נשארים 7.14 ₪", "notes": "x",
     "terms": [{"value": "16 ₪", "label": "מחיר"}, {"value": "2.44 ₪", "label": "מע\"מ", "op": "−"}, {"value": "0.22 ₪", "label": "סליקה", "op": "−"}, {"value": "6.20 ₪", "label": "חומרים", "op": "−"}],
     "result": {"value": "7.14 ₪", "label": "נשאר לכוס"}}
json.dump({"slides": [t, f, c]}, open(f"{w}/f_ok.json", "w"), ensure_ascii=False)
f["result"]["value"] = "9.14 ₪"
json.dump({"slides": [t, f, c]}, open(f"{w}/f_bad.json", "w"), ensure_ascii=False)
E
run "מצגת עם יותר מ-255 תווים של מקורות נבנית (בלי ValueError)" pass '' -- python3 "$HERE/deck_build.py" "$W/src_deck.json" "$W/src_deck.pptx"
run "טענה שמקורה מעבר ל-255 התווים מוכרת ב-qa_text" pass '' -- python3 "$HERE/qa_text.py" "$W/src_deck.pptx" --type deck
run "טבלה של 7 שורות בשקף נעצרת בהודעה ברורה" fail 'LAYOUT ERROR.*table rows do not fit' -- python3 "$HERE/deck_build.py" "$W/t7_deck.json" "$W/t7_deck.pptx"
python3 "$HERE/deck_build.py" "$W/f_ok.json" "$W/f_ok.pptx" >/dev/null 2>&1
python3 - "$W" <<'E'
import sys
from pptx import Presentation
from pptx.util import Inches
w = sys.argv[1]
p = Presentation(f"{w}/f_ok.pptx")
p.slides[1].shapes.add_textbox(Inches(1), Inches(6.9), Inches(4), Inches(0.5)).text_frame.text = "שורה שגלשה"
p.save(f"{w}/overflow.pptx")
E
run "צורה שגולשת לשורת הכותרת התחתונה נכשלת" fail 'נוגעת בשורת הכותרת התחתונה' -- python3 "$HERE/qa_deck.py" "$W/overflow.pptx"
python3 "$HERE/deck_build.py" "$W/f_bad.json" "$W/f_bad.pptx" >/dev/null 2>&1
run "נוסחת מפל (מחיר − מע\"מ − סליקה − חומרים) עם תוצאה שגויה נכשלת" fail 'נוסחה לא מתיישבת' -- python3 "$HERE/qa_deck.py" "$W/f_bad.pptx"
run "נוסחת מפל נכונה עוברת" pass '' -- python3 "$HERE/qa_deck.py" "$W/f_ok.pptx"

echo "== עובדות: חיסור במילים, ספירות, עקביות בין קבצים (qa_facts)"
printf '# כוס\n16 ₪ פחות 2.44 ₪ פחות 0.22 ₪ פחות 6.20 ₪ נשארים 9.14 ₪.\n' >"$W/minus.md"
printf '# מחקר\nתוכנית המחקר כוללת 12 משימות ב-3 שלבים.\nיום 2: טיסה לאתונה ב-10:30, 4 כרטיסים למוזיאון.\nהנחתי שהטיסה עולה 900 € לפי מה שכתבתם.\n' >"$W/counts.md"
printf '# כוס\nרווח לכוס: 7.9 ₪\n' >"$W/x_plan.md"
printf '{"רווח לכוס": 8.62}' >"$W/x_numbers.json"
run "שרשרת 'פחות' עם תוצאה שגויה נכשלת" fail 'חישוב שגוי.*9.14' -- python3 "$HERE/qa_facts.py" "$W/minus.md"
run "ספירות של התוכנית עצמה ('12 משימות', 'יום 2') אינן טענות חיצוניות" pass '' -- python3 "$HERE/qa_facts.py" "$W/counts.md" --final
run "אותה תווית בערכים שונים בין קבצים (--cross) נכשלת" fail 'בערכים שונים בין הקבצים' -- python3 "$HERE/qa_facts.py" "$W/x_plan.md" "$W/x_numbers.json" --cross

echo "== ספירת מילים אחת (qa_deck = qa_text)"
run "qa_deck ו-qa_text סופרים אותן מילים" pass '' -- python3 -c "
import sys; sys.path.insert(0, '$HERE'); import hebrew_text as H, qa_deck as Q
t = 'קפה · מאפה · מים | 16 ₪ – כן'
assert Q.words(t) == H.count_words(t) == 5, (Q.words(t), H.count_words(t))"

echo "== qa_doc: לא נשארים עמודים מהרצה קודמת"
python3 - "$W" <<'E'
import sys, docx
w = sys.argv[1]
d = docx.Document()
for i in range(120): d.add_paragraph("שורה ארוכה של טקסט בעברית כדי למלא כמה עמודים במסמך.")
d.save(f"{w}/long.docx")
d = docx.Document(); d.add_paragraph("עמוד אחד"); d.save(f"{w}/short.docx")
E
cp "$W/long.docx" "$W/sd.docx"; bash "$HERE/qa_doc.sh" "$W/sd.docx" "$W/sd" >/dev/null 2>&1; cp "$W/short.docx" "$W/sd.docx"
run "הרצה שנייה בתיקייה של מסמך ארוך משאירה רק את העמודים החדשים" pass '' -- bash -c "bash '$HERE/qa_doc.sh' '$W/sd.docx' '$W/sd' >/dev/null 2>&1; test \$(ls '$W/sd/pages' | wc -l) -eq 1 && test \$(ls '$W/sd/phone' | wc -l) -eq 1"

echo "== תוכנית עסקית ומסלול (doc_build plan / itinerary, qa_text)"
python3 - "$W" <<'E'
import json, sys
w = sys.argv[1]
p = {"type": "plan", "title": "עגלת קפה בחוף", "summary": ["המסקנה: כדאי לבדוק רישוי קודם."],
     "sections": [{"title": "השוק", "paragraphs": ["בתל אביב יש 14 מוכרי קפה בחוף לפי סקר העירייה 2025."]}]}
json.dump(p, open(f"{w}/plan_nosrc.json", "w"), ensure_ascii=False)
p["sources"] = [{"claim": "14 מוכרי קפה", "source": "סקר העירייה 2025, נבדק 11/2026", "url": "https://www.tel-aviv.gov.il"}]
json.dump(p, open(f"{w}/plan_ok.json", "w"), ensure_ascii=False)
E
python3 "$HERE/doc_build.py" "$W/plan_nosrc.json" "$W/plan_nosrc.docx" >/dev/null 2>&1
python3 "$HERE/doc_build.py" "$W/plan_ok.json" "$W/plan_ok.docx" >/dev/null 2>&1
run "תוכנית עם נתון חיצוני ובלי פרק מקורות נכשלת" fail "ואין פרק 'מקורות'" -- python3 "$HERE/qa_text.py" "$W/plan_nosrc.docx"
run "תוכנית עם מקורות וקישור עוברת, בלי --type (לא נבדקת כהצעת מחיר)" pass '' -- python3 "$HERE/qa_text.py" "$W/plan_ok.docx"
run "מסלול לדוגמה נבנה (A5, יום בעמוד)" pass '' -- python3 "$HERE/doc_build.py" "$ROOT/templates/documents/examples/itinerary.json" "$W/it.docx"

echo "== גיליון רשומות (xlsx_build records / qa_xlsx)"
python3 "$HERE/xlsx_build.py" "$ROOT/templates/sheet-model/kindergarten-payments.json" "$W/kg.xlsx" >/dev/null 2>&1
python3 - "$W" <<'E'
import sys, openpyxl
w = sys.argv[1]
b = openpyxl.load_workbook(f"{w}/kg.xlsx")
b["משפחות"]["A7"].value = 524444444            # טלפון כמספר: ה-0 נעלם
b["משפחות"]["I5"].value = "=C5+G5"             # נוסחה ששוברת את העמודה
b.save(f"{w}/kg_bad.xlsx")
E
run "גיליון רשומות: טלפון כמספר ונוסחה ששוברת עמודה נכשלים" fail 'phone number.*stored as numbers' -- python3 "$HERE/qa_xlsx.py" "$W/kg_bad.xlsx" "$W/kgq" --no-render --mutate 0
run "גיליון רשומות: נוסחה אחת לכל עמודה נבדקת לפי עמודה" fail 'column pattern' -- python3 "$HERE/qa_xlsx.py" "$W/kg_bad.xlsx" "$W/kgq2" --no-render --mutate 0
run "גיליון בלי ערכים שמורים נכשל במסירה סופית (--final)" fail 'saved without a value' -- python3 "$HERE/qa_xlsx.py" "$W/kg.xlsx" "$W/kgq3" --no-render --mutate 0 --final
run "--finalize כותב קובץ עם ערכים שמורים, ו---final עליו עובר" pass '' -- bash -c "python3 '$HERE/qa_xlsx.py' '$W/kg.xlsx' '$W/kgq4' --no-render --mutate 0 --finalize '$W/kg-final.xlsx' >/dev/null && python3 '$HERE/qa_xlsx.py' '$W/kg-final.xlsx' '$W/kgq5' --no-render --mutate 0 --final"

echo "== סבב 2: מסלול, עובדות, גיליון רשומות"
# 2. תוכן שגלש לבד לעמוד כמעט ריק במסלול (זנב טבלה / תוכנית ב) נכשל; הדוגמה עוברת
python3 - "$ROOT" "$W" <<'E'
import json, sys
root, w = sys.argv[1], sys.argv[2]
s = json.load(open(f"{root}/templates/documents/examples/itinerary.json"))
s["days"][1]["items"] = [{"time": f"{8 + i // 2}:{'00' if i % 2 == 0 else '30'}", "text": "עצירה בסיור בעיר העתיקה, עם הליכה קצרה ומנוחה"} for i in range(18)]
s["days"][1]["plan_b"] = ["חום כבד: עוברים למוזיאון האקרופוליס הממוזג.", "הכרטיס לשעה 8:00 לא ניתן להזזה."]
json.dump(s, open(f"{w}/spill.json", "w"), ensure_ascii=False)
s = json.load(open(f"{root}/templates/documents/examples/itinerary.json"))
s["days"][0]["plan_b"] = "טיסה מתעכבת: את הטיול בפלאקה עושים ביום אחר."
s["days"][1]["plan_b"] = "חום כבד: הגבעה עוברת ליום 7 בערב."
json.dump(s, open(f"{w}/planb.json", "w"), ensure_ascii=False)
E
python3 "$HERE/doc_build.py" "$W/spill.json" "$W/spill.docx" >/dev/null 2>&1
python3 "$HERE/doc_build.py" "$W/planb.json" "$W/planb.docx" >/dev/null 2>&1
run "מסלול: תוכנית ב שגלשה לבד לעמוד כמעט ריק נכשלת" fail 'אינו פותח יום או פרק' -- python3 "$HERE/qa_text.py" "$W/spill.docx"
run "מסלול: הדוגמה (תקציב ב, איפה לישון, מנוחה) עוברת בלי אזהרות" pass '' -- bash -c "python3 '$HERE/doc_build.py' '$ROOT/templates/documents/examples/itinerary.json' '$W/itx.docx' >/dev/null && python3 '$HERE/qa_text.py' '$W/itx.docx' | grep -q '0 FAIL, 0 WARN'"
run "מסלול: תוכנית ב 'ביום אחר' / יום שלא קיים מתריעה" fail "ביום אחר.*בלי לומר|מפנה ליום 7" -- bash -c "python3 '$HERE/qa_text.py' '$W/planb.docx' | grep -E 'WARN' && false"

# 3. --cross בלי אף תווית משותפת: אזהרה (ו-FAIL ב---final), לא PASS
printf '# תוכנית\nהכנסה חודשית: ₪12,000\nלקוחות: 40\n' >"$W/c1.md"
printf '{"רווח שנתי": 50000, "עלות הקמה": 87000}\n' >"$W/c2.json"
run "--cross שלא השווה כלום נכשל ב---final ומראה את התוויות" fail 'לא הושווה כלום' -- python3 "$HERE/qa_facts.py" "$W/c1.md" "$W/c2.json" --cross --final

# 4. תאריך לפני קישור שהטקסט שלו נראה כמו דומיין נספר
printf '# טיול\n- כרטיס לאקרופוליס: €20 למבוגר, נבדק 11/2026, [tickets.hh.gr](https://tickets.hh.gr)\n\n## מקורות\n- tickets.hh.gr, נבדק 11/2026\n' >"$W/dom.md"
run "תאריך לפני קישור-דומיין בשורה נספר כתאריך המקור" pass '' -- python3 "$HERE/qa_facts.py" "$W/dom.md" --final --today 2026-11-29

# 5. כותרת 'מקורות' ריקה אינה פרק מקורות
printf '# טיול\n- כרטיס כניסה לאקרופוליס: €20 למבוגר\n\n## מקורות\n' >"$W/emptysrc.md"
run "כותרת 'מקורות' בלי אף מקור מתחתיה אינה נחשבת" fail 'כותרת .מקורות. בלי אף מקור' -- bash -c "python3 '$HERE/qa_facts.py' '$W/emptysrc.md' | grep -E 'WARN' && false"

# 9. מילות מספר בחשבון ומחירי מוצרים בטבלה / בשורה עטופה
printf '# זמן בחודש\nנשארים כ-22 תשלומים להקליד. 22 × חצי דקה\n= 12 דקות.\n' >"$W/half.md"
printf '# עלות\n| | הקובץ | אפליקציה (למשל Twigsee) |\n|---|---|---|\n| שנה ראשונה | 0 ₪ | כ-29 אירו לחודש לגן קטן |\n\n- Morning, מסלול Basic, 29 ₪ לחודש לפני מע"מ\n' >"$W/prices.md"
run "'22 × חצי דקה = 12 דקות' (שורה עטופה) נכשל" fail 'חישוב שגוי.*חצי דקה' -- python3 "$HERE/qa_facts.py" "$W/half.md"
run "מחיר מוצר לחודש (שקל, אירו, בטבלה) בלי מקור נכשל במסירה" fail 'נתון חיצוני בלי מקור.*29 אירו' -- python3 "$HERE/qa_facts.py" "$W/prices.md" --final

# 21. יום בשבוע שלא תואם את התאריך
printf '# טיול, אוגוסט 2027\nיום שישי 12.8.2027: נחיתה.\nשבת 14.8: אקרופוליס.\n' >"$W/wd.md"
run "'יום שישי 12.8.2027' (יום חמישי) נכשל" fail 'יום בשבוע לא תואם.*12.8.2027' -- python3 "$HERE/qa_facts.py" "$W/wd.md"

# 10. קובץ התחלה ריק: רשימה נפתחת ריקה היא WARN, והקובץ עובר --final
python3 "$HERE/xlsx_build.py" "$ROOT/templates/sheet-model/kindergarten-payments.json" "$W/kg-start.xlsx" --starter >/dev/null 2>&1
run "גיליון רשומות: קובץ התחלה ריק עובר --final (בלי שורת דוגמה מזויפת)" pass '' -- python3 "$HERE/qa_xlsx.py" "$W/kg-start.xlsx" "$W/kgs" --no-render --mutate 0 --final --finalize "$W/kg-start-final.xlsx"

# 11 + 17. קישור וואטסאפ מקודד % & # + " ושורה חדשה; סכום / תאריך שהודבקו כטקסט מעלים בדיקה
python3 "$HERE/xlsx_build.py" "$ROOT/templates/sheet-model/kindergarten-payments.json" "$W/kg2.xlsx" >/dev/null 2>&1
python3 - "$W" <<'E'
import sys, openpyxl, datetime
w = sys.argv[1]
b = openpyxl.load_workbook(f"{w}/kg2.xlsx")
s = b["הגדרות"]
for r in range(4, 20):
    if s.cell(row=r, column=1).value and "איך משלמים" in s.cell(row=r, column=1).value:
        s.cell(row=r, column=3).value = 'ביט 100% & "מהר" #גן + תודה'
b.save(f"{w}/kg_enc.xlsx")
b = openpyxl.load_workbook(f"{w}/kg2.xlsx")
b["תשלומים"]["C5"].value = "3600"                      # סכום שהודבק כטקסט
b.save(f"{w}/kg_txt.xlsx")
E
cat >"$W/enc_check.py" <<'P'
import sys, openpyxl
ws = openpyxl.load_workbook(sys.argv[1], data_only=True)["משפחות"]
col = next(c.column for c in ws[3] if c.value and "קישור" in str(c.value))
urls = [ws.cell(row=r, column=col).value for r in range(4, 12) if ws.cell(row=r, column=col).value]
t = urls[1].split("?text=")[1]
ok = all(x in t for x in ("%25", "%26", "%22", "%23", "%2B")) and not any(x in t for x in '&#"+ ')
print(t[:200]); sys.exit(0 if ok else 1)
P
python3 "$HERE/qa_xlsx.py" "$W/kg_enc.xlsx" "$W/kge" --no-render --mutate 0 >/dev/null 2>&1
run "קישור וואטסאפ: % & # + \" ורווח מקודדים (בלי ENCODEURL)" pass '' -- python3 "$W/enc_check.py" "$W/kge/recalculated.xlsx"
run "סכום שהודבק כטקסט בתשלומים נכשל בבדיקה של הקובץ" fail 'model check.*not TRUE.*טקסט' -- python3 "$HERE/qa_xlsx.py" "$W/kg_txt.xlsx" "$W/kgt" --no-render --mutate 0
python3 - "$W" <<'E'
import sys, openpyxl
w = sys.argv[1]
b = openpyxl.Workbook(); s = b.active; s.sheet_view.rightToLeft = True
s["A1"] = "תזכורת"
s["A2"] = '=HYPERLINK("https://wa.me/972501234567?text="&SUBSTITUTE("שלום, יתרה & #1: 100 ש""ח"," ","%20"),"שליחה")'
b.save(f"{w}/raw_link.xlsx")
E
run "קישור וואטסאפ שמקודדים בו רק רווחים (& # \" גולמיים) נכשל" fail 'message not encoded' -- python3 "$HERE/qa_xlsx.py" "$W/raw_link.xlsx" "$W/rl" --no-render --mutate 0
# 47. טווח בתוך מכפלה ("22 × 2–3 = 44–66") נבדק בשני הקצוות
printf '# זמן\n- 22 תשלומים × 2–3 דקות = 44–70 דקות.\n' >"$W/rng.md"
run "טווח במכפלה עם קצה שגוי נכשל" fail 'חישוב שגוי.*44–70' -- python3 "$HERE/qa_facts.py" "$W/rng.md"
# 49. ילד שעזב: "מאז מתי" מהחודש הראשון שלא שולם, וחודשי פיגור נספרים רק עד החודש האחרון שחויב
cat >"$W/left_check.py" <<'P'
import sys, openpyxl
ws = openpyxl.load_workbook(sys.argv[1], data_only=True)["משפחות"]
h = {c.value: c.column for c in ws[3] if c.value}
for r in range(4, 12):
    if ws.cell(row=r, column=1).value == "0506666666":          # יוסי: הילד עזב אחרי אוקטובר, שולם ספטמבר בלבד
        since, behind = ws.cell(row=r, column=h["מאז מתי"]).value, ws.cell(row=r, column=h["חודשים בפיגור"]).value
        print(since, behind); sys.exit(0 if (since, behind) == ("10/2026", 1) else 1)
sys.exit(1)
P
python3 "$HERE/qa_xlsx.py" "$W/kg2.xlsx" "$W/kgl" --no-render --mutate 0 >/dev/null 2>&1
run "גיליון רשומות: ילד שעזב - מאז 10/2026, חודש פיגור אחד (לא ממשיכים לספור אחרי שעזב)" pass '' -- python3 "$W/left_check.py" "$W/kgl/recalculated.xlsx"

echo "== 11. גן: תרחישים קבועים (צ'קים, אחים, ילד שעזב)"
# 50. גן: תרחישים עם תוצאה צפויה קבועה (צ'קים לכל השנה וצ'ק שחזר, צ'ק שמכסה חודש שחויב, אחים, ילד שעזב, כפול, טלפון)
python3 "$HERE/xlsx_build.py" "$ROOT/templates/sheet-model/kindergarten-payments.json" "$W/kgsc.xlsx" --starter >/dev/null 2>&1
python3 - "$W" <<'E'
import sys, datetime as dt, openpyxl
w = sys.argv[1]; D = dt.datetime
def months(n, day):                          # ספטמבר 2026 והלאה
    return [D(2026 + (8 + m) // 12, (8 + m) % 12 + 1, day) for m in range(n)]
def make(name, fams, kids, pays):
    b = openpyxl.load_workbook(f"{w}/kgsc.xlsx")
    b["הגדרות"]["C4"] = D(2026, 11, 30)                                     # נכון לתאריך
    for i, (ph, nm) in enumerate(fams):
        b["משפחות"].cell(4 + i, 1, ph); b["משפחות"].cell(4 + i, 2, nm)
    for i, row in enumerate(kids):                                         # שם, הורה, קבוצה, סכום, התחלה, חודש אחרון
        for j, v in enumerate(row):
            if v is not None: b["ילדים"].cell(4 + i, 1 + j, v)
    for i, row in enumerate(pays):                                         # תאריך, הורה, סכום, סוג, אמצעי, הערה
        for j, v in enumerate(row):
            if v is not None: b["תשלומים"].cell(4 + i, 1 + j, v)
    b.save(f"{w}/sc_{name}.xlsx")
L = "רוני לוי · 0547654321"; F = [("0547654321", "רוני לוי")]
make("cheques", F, [("אורי", L, None, 2500, D(2026, 9, 1), None)],
     [(d, L, 2500, "שכר לימוד", "צ'ק", None) for d in months(12, 10)] + [(D(2026, 11, 15), L, -2500, "צ'ק חוזר", "צ'ק", None)])
make("cover", F, [("אורי", L, None, 1800, D(2026, 9, 1), None)],
     [(D(2026, 9, 2), L, 1800, "שכר לימוד", "ביט", None), (D(2026, 10, 2), L, 1800, "שכר לימוד", "ביט", None),
      (D(2026, 12, 15), L, 3600, "שכר לימוד", "צ'ק", "נובמבר ודצמבר")])
make("siblings", F, [(n, L, None, 1500, D(2026, 9, 1), None) for n in ("נועה", "איתי", "תמר", "יואב", "שירה", "ליאור")],
     [(D(2026, 9, 1), L, 9000, "שכר לימוד", "העברה", None), (D(2026, 10, 1), L, 9000, "שכר לימוד", "העברה", None)])
make("left", F, [("אורי", L, None, 2000, D(2026, 9, 1), None), ("מאיה", L, None, 1500, D(2026, 9, 1), D(2026, 10, 1))],
     [(D(2026, 9, 3), L, 3500, "שכר לימוד", "העברה", None), (D(2026, 10, 3), L, 3500, "שכר לימוד", "העברה", None),
      (D(2026, 12, 10), L, 4000, "שכר לימוד", "צ'ק", "נובמבר ודצמבר")] +
     [(d, L, 2000, "שכר לימוד", "צ'ק", None) for d in months(12, 10)[4:]])
make("dup", F, [("אורי", L, None, 1800, D(2026, 9, 1), None)],
     [(D(2026, 9, 3), L, 1800, "שכר לימוד", "ביט", None), (D(2026, 9, 8), L, 1800, "שכר לימוד", "העברה", None)])
make("nine", [("054765432", "רוני לוי")], [], [])
E
cat >"$W/kgsc.py" <<'P'
import sys, urllib.parse, openpyxl
fn, sc = sys.argv[1], sys.argv[2]
wb = openpyxl.load_workbook(fn, data_only=True)
f = wb["משפחות"]; h = {str(c.value).split(" (")[0]: c.column for c in f[3] if c.value}
g = lambda k: f.cell(4, h[k]).value
url = urllib.parse.unquote(str(g("קישור")).split("?text=")[-1])
top = [str(wb["לוח"].cell(r, 3).value or "") for r in range(5, 30)]
status = str(wb["לוח"]["C3"].value)
dup = [r for r in range(4, 30) if wb["תשלומים"].cell(r, 8).value]
got = dict(balance=g('סה"כ לתשלום'), remind=g("לתזכורת עכשיו"), covered=g("מזה מכוסה בצ'ק דחוי"),
           since=g("מאז מתי"), behind=g("חודשים בפיגור"), names=g("שמות הילדים"), ok=status.startswith("✔"), dup=dup)
want = {"cheques": dict(balance=2500, remind=2500, covered=0, since="11/2026", behind=1, ok=True, dup=[]),
        "cover": dict(balance=1800, remind=0, covered=1800, ok=True),
        "siblings": dict(balance=9000, remind=9000, names="נועה, איתי, תמר, יואב, שירה ועוד 1", ok=True),
        "left": dict(balance=2000, remind=0, covered=2000, since="11/2026", behind=1, ok=True),
        "dup": dict(ok=False, dup=[4, 5]),
        "nine": dict(ok=False)}[sc]
bad = {k: (got[k], v) for k, v in want.items() if got[k] != v}
if sc in ("cheques", "siblings"):              # הסכום ברשימה = הסכום בהודעה, והקישור נפתח באקסל
    amt = f"₪{want['remind']:,}"
    if not any(t.startswith(amt) for t in top) or f"סה\"כ {amt}." not in url or len(str(g("קישור"))) > 255:
        bad["list/message"] = (top[:12], url)
if sc == "cover" and (any(t.startswith("₪") for t in top) or g("תזכורת")):
    bad["no reminder"] = (top[:12], g("תזכורת"))
if sc == "nine":
    w2 = openpyxl.load_workbook(fn)
    dv = [d.formula1 for d in w2["משפחות"].data_validations.dataValidation if "LEN" in str(d.formula1)]
    if not dv or "PhoneDigits" not in dv[0] or ">=" in dv[0]:
        bad["validation"] = dv
print(sc, got); print("BAD" if bad else "OK", bad); sys.exit(1 if bad else 0)
P
for s in cheques cover siblings left dup nine; do python3 "$HERE/qa_xlsx.py" "$W/sc_$s.xlsx" "$W/q_sc_$s" --no-render --mutate 0 >/dev/null 2>&1; done
run "גן: צ'קים לכל השנה וצ'ק שחזר - חוב ₪2,500 לתזכורת, ברשימה ובהודעה" pass '' -- python3 "$W/kgsc.py" "$W/q_sc_cheques/recalculated.xlsx" cheques
run "גן: צ'ק דחוי שמכסה גם חודש שחויב - יורד מהתזכורת" pass '' -- python3 "$W/kgsc.py" "$W/q_sc_cover/recalculated.xlsx" cover
run "גן: אחים - 6 ילדים: 5 שמות ו'ועוד 1', הקישור עד 255" pass '' -- python3 "$W/kgsc.py" "$W/q_sc_siblings/recalculated.xlsx" siblings
run "גן: ילד שעזב וצ'ק לנובמבר+דצמבר - לא מחייבים את מי שעזב קדימה" pass '' -- python3 "$W/kgsc.py" "$W/q_sc_left/recalculated.xlsx" left
run "גן: אותו הורה ואותו סכום בהפרש 5 ימים - 'כפול?' ו-✖" pass '' -- python3 "$W/kgsc.py" "$W/q_sc_dup/recalculated.xlsx" dup
run "גן: טלפון של 9 ספרות - ✖, והאימות בתא דורש 10" pass '' -- python3 "$W/kgsc.py" "$W/q_sc_nine/recalculated.xlsx" nine

echo "== 9. שער המסירה (delivery_gate)"
mkdir -p "$W/gate"; echo v1 >"$W/gate/d.pdf"
H=$(python3 "$HERE/delivery_gate.py" --hash "$W/gate/d.pdf" | python3 -c "import json,sys;print(json.load(sys.stdin)['d.pdf'])")
echo "{\"critic\":\"independent-subagent\",\"score\":21,\"max\":24,\"threshold\":20,\"auto_fail\":[],\"files\":{\"d.pdf\":\"$H\"}}" >"$W/gate/c.json"
echo "{\"critic\":\"independent-subagent\",\"score\":19,\"max\":24,\"threshold\":20,\"auto_fail\":[],\"files\":{\"d.pdf\":\"$H\"}}" >"$W/gate/low.json"
run "מסירה עם מבקר וציון מעל הסף עוברת"        pass ''              -- python3 "$HERE/delivery_gate.py" "$W/gate/c.json" "$W/gate/d.pdf"
run "ציון מתחת לסף חוסם מסירה"                 fail 'מתחת לסף'      -- python3 "$HERE/delivery_gate.py" "$W/gate/low.json" "$W/gate/d.pdf"
run "בלי דוח מבקר אין מסירה"                   fail 'אין דוח מבקר'  -- python3 "$HERE/delivery_gate.py" "$W/gate/none.json" "$W/gate/d.pdf"
echo v2 >>"$W/gate/d.pdf"
run "קובץ ששונה אחרי הביקורת חוסם מסירה"       fail 'השתנה אחרי הביקורת' -- python3 "$HERE/delivery_gate.py" "$W/gate/c.json" "$W/gate/d.pdf"

echo "== 8. קריוקי (רק כשיש סביבה ופלט קיים: KARAOKE_TIMING=<...-timing-orig.json>)"
KPY="${KARAOKE_PY:-$HOME/.venvs/karaoke/bin/python}"
if [ -n "${KARAOKE_TIMING:-}" ] && [ -x "$KPY" ]; then
  run "קריוקי אמיתי עובר את בדיקת הסנכרון"     pass    ''   -- "$KPY" "$HERE/karaoke/qa_karaoke.py" "$KARAOKE_TIMING" --out "$W/kq0" --no-bleed-model
  run "קריוקי מוזז ב-0.4 שנ' נכשל"             fail    'FAIL' -- "$KPY" "$HERE/karaoke/qa_karaoke.py" "$KARAOKE_TIMING" --out "$W/kq1" --no-bleed-model --shift 0.4
else say SKIP "קריוקי (אין KARAOKE_TIMING או ~/.venvs/karaoke)"; fi

echo
echo "סיכום: $ok OK, $gap GAP (חורים ידועים, REVIEW.md), $broken BROKEN"
[ $broken -eq 0 ]
