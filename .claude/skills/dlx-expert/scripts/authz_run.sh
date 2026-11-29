#!/usr/bin/env bash
# authz_run.sh: מריץ את qa_authz.mjs על כל זוג תפקידים, כל אחד על נתוני הדמו טריים ועל שרת שהופעל מחדש.
# למה: הבודק שולח בקשות כתיבה אמיתיות ונועל חשבונות (בדיקת הגבלת הניסיונות). ריצה שנייה על אותם נתונים מדווחת
# "שינוי" מהריצה הקודמת, ומשתמש נעול נראה כמו "נדחה". לכן: איפוס נתונים -> הפעלת שרת -> יצירת config -> בדיקה -> עצירה.
#
#   bash authz_run.sh --reset 'DB_FILE=data/qa.db node scripts/seed.mjs --fresh' \
#                     --start 'DB_FILE=data/qa.db PORT=3200 node src/server.mjs' --wait http://127.0.0.1:3200/ \
#                     --gen 'node <skill>/scripts/authz_gen.mjs authz.spec.json qa/authz' \
#                     --env .env.qa --out qa/authz  barber-vs-barber admin-vs-barber
#
#   ארגומנטים בסוף: שמות זוגות (=> <out>/authz.<name>.json, אחרי --gen) או נתיבים לקובצי config.
#   --reset   פקודה שמרימה נתוני דמו טריים (גם מאפסת נעילות, כי המסד חדש)        (חובה כשיש כתיבות)
#   --start   פקודה שמפעילה את השרת (רצה ברקע, נעצרת בסוף כל זוג)
#   --wait    כתובת שחייבת לענות לפני הבדיקה (עד 30 שנ')
#   --gen     פקודה שכותבת את קובצי ה-config מהנתונים הטריים (המזהים משתנים בכל seed)
#   --between פקודה נוספת בין זוגות (למשל איפוס נעילות כשאין --reset)
#   --env     קובץ משתנים (סיסמאות דמו של סביבת הבדיקה) שנטען לפני הכל
#   --cwd     תיקיית הפרויקט (ברירת מחדל: התיקייה הנוכחית)
# יוצא 1 אם זוג אחד לפחות נכשל. סיכום: <out>/summary.txt
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
RESET= START= WAIT= GEN= BETWEEN= ENVF= OUT=./qa_authz_out CWD=.
names=()
while [ $# -gt 0 ]; do
  case "$1" in
    --reset) RESET="$2"; shift 2 ;; --start) START="$2"; shift 2 ;; --wait) WAIT="$2"; shift 2 ;;
    --gen) GEN="$2"; shift 2 ;; --between) BETWEEN="$2"; shift 2 ;; --env) ENVF="$2"; shift 2 ;;
    --out) OUT="$2"; shift 2 ;; --cwd) CWD="$2"; shift 2 ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    *) names+=("$1"); shift ;;
  esac
done
[ ${#names[@]} -gt 0 ] || { echo "authz_run.sh: no role pairs / configs given (see --help)"; exit 2; }
cd "$CWD" || exit 2
mkdir -p "$OUT"; OUT="$(cd "$OUT" && pwd)"
[ -n "$ENVF" ] && { set -a; . "$ENVF"; set +a; }
SRV=
stop(){ [ -n "$SRV" ] && { kill -- -"$SRV" 2>/dev/null || kill "$SRV" 2>/dev/null; wait "$SRV" 2>/dev/null; }; SRV=; }
trap stop EXIT
waitfor(){ local u="$1" i; for i in $(seq 1 60); do node -e "fetch(process.argv[1],{redirect:'manual'}).then(()=>process.exit(0),()=>process.exit(1))" "$u" 2>/dev/null && return 0; sleep 0.5; done; return 1; }
rc_all=0; : >"$OUT/summary.txt"
for n in "${names[@]}"; do
  stop
  [ -n "$BETWEEN" ] && bash -c "$BETWEEN" >>"$OUT/run.log" 2>&1
  if [ -n "$RESET" ]; then bash -c "$RESET" >>"$OUT/run.log" 2>&1 || { echo "$n: reset failed (see $OUT/run.log)" | tee -a "$OUT/summary.txt"; rc_all=1; continue; }; fi
  if [ -n "$START" ]; then setsid bash -c "$START" >"$OUT/server-$(basename "$n" .json).log" 2>&1 & SRV=$!; fi
  if [ -n "$WAIT" ] && ! waitfor "$WAIT"; then echo "$n: server did not answer at $WAIT (see $OUT/server-*.log)" | tee -a "$OUT/summary.txt"; rc_all=1; continue; fi
  if [ -n "$GEN" ]; then bash -c "$GEN" >>"$OUT/run.log" 2>&1 || { echo "$n: config generator failed (see $OUT/run.log)" | tee -a "$OUT/summary.txt"; rc_all=1; continue; }; fi
  cfg="$n"; [ -f "$cfg" ] || cfg="$OUT/authz.$n.json"
  [ -f "$cfg" ] || { echo "$n: no config $cfg" | tee -a "$OUT/summary.txt"; rc_all=1; continue; }
  b="$(basename "$cfg" .json)"
  node "$HERE/qa_authz.mjs" "$cfg" "$OUT/$b.report.json" >"$OUT/$b.txt" 2>&1; rc=$?
  echo "$n: exit=$rc  $(grep -E '^[0-9]+ FAIL' "$OUT/$b.txt")" | tee -a "$OUT/summary.txt"
  [ $rc -ne 0 ] && rc_all=1
done
stop
echo "full output: $OUT/<pair>.txt  summary: $OUT/summary.txt"
exit $rc_all
