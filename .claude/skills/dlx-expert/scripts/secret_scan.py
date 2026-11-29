#!/usr/bin/env python3
"""secret_scan.py <repo-dir> [--history-only | --tree-only] [--allow REGEX ...] [--strict]

חלופה חינמית ל-gitleaks כשאי אפשר להתקין אותו: סורק את הקבצים שבמאגר (git ls-files) ואת **כל ההיסטוריה**
(git log -p --all, כולל קבצים שנמחקו) אחרי מפתחות וסודות. מפתח שנכנס פעם אחת ל-git דלף, גם אם נמחק אחר כך:
מחליפים אותו אצל הספק, לא רק מוחקים.

FAIL (קוד יציאה 1): מפתח בתבנית מוכרת (AWS, Stripe live, GitHub, Slack, Google, Anthropic, OpenAI, מפתח פרטי,
JWT של service_role, כתובת מסד נתונים עם סיסמה), או קובץ .env אמיתי ב-git.
WARN: השמה כללית כמו password = "..." / api_key: "..." (עם --strict גם היא FAIL).
דילוג: ערכי דוגמה (example, changeme, xxx, ${env:...}, <...>), שורה עם "secret-scan: ok", ו---allow REGEX.
זה לא מחליף את gitleaks (אלפי תבניות ובדיקת אנטרופיה); כותבים במסירה "נסרק ב-secret_scan.py (חלופה ל-gitleaks)".
"""
import re
import subprocess
import sys

SPECIFIC = [
    ('AWS access key', r'\b(AKIA|ASIA)[0-9A-Z]{16}\b'),
    ('private key', r'-----BEGIN (RSA |EC |OPENSSH |DSA |PGP |ENCRYPTED )?PRIVATE KEY( BLOCK)?-----'),
    ('Stripe live key', r'\b(sk|rk)_live_[0-9a-zA-Z]{16,}'),
    ('GitHub token', r'\b(ghp|gho|ghu|ghs|ghr)_[0-9A-Za-z]{30,}|\bgithub_pat_[0-9A-Za-z_]{40,}'),
    ('Slack token', r'\bxox[abprs]-[0-9A-Za-z-]{10,}'),
    ('Google API key', r'\bAIza[0-9A-Za-z_\-]{35}\b'),
    ('Anthropic API key', r'\bsk-ant-[0-9A-Za-z_\-]{20,}'),
    ('OpenAI API key', r'\bsk-(proj-)?[A-Za-z0-9_\-]{32,}'),
    ('Twilio key', r'\bSK[0-9a-fA-F]{32}\b'),
    ('SendGrid key', r'\bSG\.[0-9A-Za-z_\-]{16,}\.[0-9A-Za-z_\-]{16,}'),
    ('JWT (check: service_role / secret?)', r'\beyJ[0-9A-Za-z_\-]{10,}\.eyJ[0-9A-Za-z_\-]{10,}\.[0-9A-Za-z_\-]{10,}'),
    ('database URL with password', r'\b(postgres(ql)?|mysql|mongodb(\+srv)?|redis|amqp)://[^\s:/@]+:[^\s@/]{3,}@'),
]
GENERIC = r'''(?i)\b(pass(word|wd)?|secret|api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|private[_-]?key|token)\b["']?\s*[:=]\s*["']([^"'\s]{8,})["']'''
DUMMY = re.compile(r'(?i)example|changeme|change-me|xxx|placeholder|dummy|your[_-]|<[^>]*>|\$\{|\{\{|process\.env|os\.environ|getenv|^\*+$|test-?pass|qa-')
ENV_FILE = re.compile(r'(^|/)\.env(\.[\w-]+)?$')
ENV_OK = re.compile(r'\.env\.(example|sample|template|dist)$')


def git(repo, *args):
    return subprocess.run(['git', '-C', repo, *args], capture_output=True, text=True, errors='replace').stdout


def scan_line(line, allow):
    if 'secret-scan: ok' in line or any(a.search(line) for a in allow):
        return []
    out = []
    for name, pat in SPECIFIC:
        m = re.search(pat, line)
        if m and not DUMMY.search(m.group(0)):
            if name.startswith('JWT') and 'service_role' not in line and not re.search(r'(?i)secret|service', line):
                out.append(('WARN', name, m.group(0)))
            else:
                out.append(('FAIL', name, m.group(0)))
    m = re.search(GENERIC, line)
    if m and not DUMMY.search(m.group(3)) and not out:
        out.append(('WARN', 'hard-coded ' + m.group(1).lower(), m.group(3)))
    return out


def mask(v):
    return v[:4] + '…' + v[-2:] if len(v) > 8 else '…'


def main():
    a = sys.argv[1:]
    if not a or a[0].startswith('-'):
        print(__doc__)
        sys.exit(2)
    repo, strict = a[0], '--strict' in a
    allow = [re.compile(a[i + 1]) for i, x in enumerate(a) if x == '--allow' and i + 1 < len(a)]
    if not git(repo, 'rev-parse', '--git-dir').strip():
        print(f'FAIL  {repo} is not a git repository (no history to scan: is there git at all?)')
        sys.exit(1)
    findings = []
    if '--history-only' not in a:
        for f in git(repo, 'ls-files').splitlines():
            if ENV_FILE.search(f) and not ENV_OK.search(f):
                findings.append(('FAIL', f'{f}', 'a real .env file is committed', ''))
            try:
                with open(f'{repo}/{f}', encoding='utf-8', errors='replace') as fh:
                    for n, line in enumerate(fh, 1):
                        for kind, name, val in scan_line(line, allow):
                            findings.append((kind, f'{f}:{n}', name, mask(val)))
            except (IsADirectoryError, FileNotFoundError):
                pass
    if '--tree-only' not in a:
        commit, fname, seen = '', '', set()
        for f in git(repo, 'log', '--all', '--name-only', '--format=', '--diff-filter=A').splitlines():
            if ENV_FILE.search(f) and not ENV_OK.search(f) and f not in seen:
                seen.add(f)
                findings.append(('FAIL', f'history:{f}', 'a .env file was committed at some point', ''))
        for line in git(repo, 'log', '-p', '--all', '--no-color', '--format=commit %h').splitlines():
            if line.startswith('commit '):
                commit = line.split()[1]
            elif line.startswith('+++ b/'):
                fname = line[6:]
            elif line.startswith('+') and not line.startswith('+++'):
                for kind, name, val in scan_line(line[1:], allow):
                    key = (name, val)
                    if key in seen:
                        continue
                    seen.add(key)
                    findings.append((kind, f'history {commit} {fname}', name, mask(val)))
    nfail = 0
    for kind, where, name, val in findings:
        if strict and kind == 'WARN':
            kind = 'FAIL'
        nfail += kind == 'FAIL'
        print(f'{kind:5} {where}: {name} {val}'.rstrip())
    commits = git(repo, 'rev-list', '--all', '--count').strip() or '0'
    print(f'\n{nfail} FAIL, {len(findings) - nfail} WARN  (files in git + {commits} commit(s) of history; free fallback for gitleaks)')
    sys.exit(1 if nfail else 0)


if __name__ == '__main__':
    main()
