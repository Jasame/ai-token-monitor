"""Settings, budgets, alerts and the short summary shown in the menu bar."""
import json
import os
import subprocess
import sys
from calendar import monthrange
from datetime import date, datetime, timedelta
from pathlib import Path

FILE = Path(__file__).with_name('settings.json')
DEFAULTS = {'daily': 0, 'monthly': 0, 'notify': True, 'menubar': True, 'show': 'tokens', 'lang': ''}
LEVELS = (80, 100)


def load():
    try:
        stored = json.loads(FILE.read_text())
        return {**DEFAULTS, **clean(stored), 'sent': stored.get('sent') if isinstance(stored.get('sent'), dict) else {}}
    except (OSError, ValueError, AttributeError, TypeError):
        return {**DEFAULTS, 'sent': {}}


def clean(values):
    """Accept only known keys with sensible values. Anything else raises ValueError."""
    result = {}
    for key, value in values.items():
        if key in ('daily', 'monthly'):
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not 0 <= value <= 10**7:
                raise ValueError(key)
            result[key] = round(float(value), 2)
        elif key in ('notify', 'menubar'):
            if not isinstance(value, bool):
                raise ValueError(key)
            result[key] = value
        elif key == 'show' and value in ('tokens', 'usd'):
            result[key] = value
        elif key == 'lang' and value in ('', 'zh', 'en'):
            result[key] = value
        elif key != 'sent':
            raise ValueError(key)
    return result


def store(settings):
    part = FILE.with_suffix('.part')
    part.write_text(json.dumps(settings, indent=1))
    part.chmod(0o600)
    os.replace(part, FILE)


def cost(point):
    return point[2]+point[3]


def budget(report, settings):
    """Spending of today and this month, and where the month ends at the pace of the last seven days."""
    series, stamp = report['series'], report['stamp']
    today = date.fromisoformat(stamp[:10])
    days = {}
    for hour, point in series.items():
        days[hour[:10]] = days.get(hour[:10], 0)+cost(point)
    month = sum(v for day, v in days.items() if day[:7] == stamp[:7])
    begin = min(days, default=stamp[:10])
    recent = [(today-timedelta(days=n)).isoformat() for n in range(1, 8)]
    recent = [days.get(day, 0) for day in recent if day >= begin]
    passed = (int(stamp[11:13])*60+int(stamp[14:16]))/1440
    spent = days.get(stamp[:10], 0)
    pace = sum(recent)/len(recent) if recent else spent/max(passed, 1/24)
    length = monthrange(today.year, today.month)[1]
    rest = length-today.day
    return dict(today=spent, month=month, pace=pace, days=length, day=today.day,
                forecast=month+max(0, pace-spent)+pace*rest, daily=settings['daily'], monthly=settings['monthly'])


def summary(report, settings):
    series, stamp = report['series'], report['stamp']
    today = date.fromisoformat(stamp[:10])
    blank = [0, 0, 0, 0, 0]
    day = [series.get(f'{today}T{h:02}', blank) for h in range(24)]
    before = [series.get(f'{today-timedelta(days=1)}T{h:02}', blank) for h in range(24)]
    now, prior = report['periods']['1']
    top = sorted(now.items(), key=lambda item: -(item[1][0]+item[1][1]))[:4]
    return dict(stamp=stamp, tokens=sum(p[0]+p[1] for p in day), cache=sum(p[0] for p in day), usd=sum(map(cost, day)),
                hours=[[p[0], p[1], round(cost(p), 4)] for p in day], before=[[p[0]+p[1], round(cost(p), 4)] for p in before],
                priorTokens=sum(p[0]+p[1] for p in prior.values()), priorUsd=sum(map(cost, prior.values())),
                models=[[name, p[0]+p[1], round(cost(p), 4)] for name, p in top], budget=budget(report, settings))


def alerts(report, settings):
    """New alerts as (key, level, spent, limit). Each level is reported once per day or month."""
    state, stamp, found = budget(report, settings), report['stamp'], []
    for name, spent, period in (('daily', state['today'], stamp[:10]), ('monthly', state['month'], stamp[:7])):
        limit = settings[name]
        if not limit:
            continue
        reached = max((level for level in LEVELS if spent*100 >= level*limit), default=0)
        mark = f'{period} {limit:g}'
        if reached > (settings['sent'].get(name) or {}).get(mark, 0):
            settings['sent'][name] = {mark: reached}
            found.append((name, reached, spent, limit))
    return found


def language(settings):
    if settings['lang']:
        return settings['lang']
    try:
        first = subprocess.run(['defaults', 'read', '-g', 'AppleLanguages'], capture_output=True, text=True, timeout=5).stdout
        return 'zh' if '"zh' in first.split(',')[0] else 'en'
    except (OSError, subprocess.SubprocessError):
        return 'zh'


def notify(found, settings):
    if sys.platform != 'darwin':
        return
    chinese = language(settings) == 'zh'
    for name, level, spent, limit in found:
        if chinese:
            title = ('今天' if name == 'daily' else '本月')+('已超过预算' if level >= 100 else f'已用掉预算的 {spent/limit:.0%}')
            text = f'估价 ${spent:,.2f}，预算 ${limit:,.2f}'
        else:
            title = ('Today' if name == 'daily' else 'This month')+(' is over budget' if level >= 100 else f' has used {spent/limit:.0%} of the budget')
            text = f'Estimated ${spent:,.2f} of ${limit:,.2f}'
        script = 'on run argv\ndisplay notification (item 2 of argv) with title "AI Token Monitor" subtitle (item 1 of argv)\nend run'
        try:
            subprocess.run(['osascript', '-e', script, title, text], timeout=15, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except (OSError, subprocess.SubprocessError):
            pass
