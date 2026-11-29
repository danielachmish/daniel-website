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
  [ -e "$ROOT/references/$r" ] || [ -e "$ROOT/$r" ] || find "$ROOT" -name "$r" | grep -q . || [[ "$r" =~ ^(brand|plan|production-plan|CREDITS)\.md$ ]] || { say BROKEN "SKILL.md מזכיר $r שלא קיים"; bad=1; }; done
[ $bad = 0 ] && { say OK "תחביר והפניות"; ok=$((ok+1)); } || broken=$((broken+1))
# allowed-tools בלי Bash = כל סקריפט בדיקה דורש אישור ידני
grep -qE '^allowed-tools:.*Bash.*Agent' "$ROOT/SKILL.md" && { say OK "Bash ו-Agent ב-allowed-tools"; ok=$((ok+1)); } || { say BROKEN "allowed-tools בלי Bash ו-Agent (הבדיקות והמבקר ידרשו אישור ידני)"; broken=$((broken+1)); }
# כל בודק בטבלת התחומים של SKILL.md קיים, וכל qa_* בתיקייה מופיע בטבלה
for q in $(ls "$HERE" | grep -E '^qa_.*\.(py|sh|mjs)$'); do grep -q "$q" "$ROOT/SKILL.md" || { say BROKEN "$q לא מופיע ב-SKILL.md (אף אחד לא יריץ אותו)"; broken=$((broken+1)); }; done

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
