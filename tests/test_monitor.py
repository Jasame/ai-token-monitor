"""Regression tests. All logs here are invented and written to a temporary home folder.

Run from the repository root: python3 -B -m unittest discover -s tests
"""
import contextlib
import datetime
import json
import os
import plistlib
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from names import display  # noqa: E402

NOW = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=2)
STAMP = NOW.isoformat(timespec='milliseconds').replace('+00:00', 'Z')

# Where desktop apps keep their data.
APPS = {'darwin': 'Library/Application Support', 'win32': 'AppData/Roaming'}.get(sys.platform, '.config')


def claude(message, model='claude-opus-5-5', counts=(10, 100, 5, 20), **extra):
    usage = dict(zip(('input_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens', 'output_tokens'), counts))
    return dict(type='assistant', timestamp=STAMP, requestId='req-'+message,
                message=dict(id=message, model=model, usage=usage), **extra)


def codex(total, inp=0, cached=0, out=0, stamp=STAMP):
    use = dict(input_tokens=inp, cached_input_tokens=cached, cache_write_input_tokens=0, output_tokens=out, total_tokens=total)
    return dict(type='event_msg', timestamp=stamp, payload=dict(type='token_count', info=dict(total_token_usage=use, last_token_usage=use)))


def context(model, **extra):
    return dict(type='session_meta', timestamp=STAMP, payload=dict(model=model, **extra))


class Case(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.home = Path(folder.name).resolve()/'home'
        self.home.mkdir()
        self.env = {k: v for k, v in os.environ.items() if k not in ('CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'T3CODE_HOME')}
        for name in ('XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'TZ'):
            self.env.pop(name, None)
        self.env.update(HOME=str(self.home), USERPROFILE=str(self.home), APPDATA=str(self.home/'AppData/Roaming'), LOCALAPPDATA=str(self.home/'AppData/Local'))
        self.env['MONITOR_HISTORY'] = str(self.home.parent/'history.sqlite3')

    def write(self, path, *records):
        target = self.home/path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(''.join((r if isinstance(r, str) else json.dumps(r, separators=(',', ':')))+'\n' for r in records))
        return target

    def report(self, **env):
        run = dict(check=True, stdout=subprocess.PIPE, env={**self.env, **env}, cwd=ROOT)
        raw = subprocess.run([sys.executable, '-B', 'collect.py'], **run).stdout
        result = json.loads(subprocess.run([sys.executable, '-B', 'estimate.py'], input=raw, **run).stdout)
        self.assertEqual(result['read']+result['other'], result['total'])
        self.assertEqual(sum(c['read']+c['other'] for c in result['clients'].values()), result['total'])
        return result

    def row(self, report, model):
        return next(r for r in report['rows'] if r['model'] == model)


class Undetailed(Case):
    def test_total_only_codex_records_are_kept_and_not_priced(self):
        for i in range(16):
            self.write(f'.codex/sessions/{i}.jsonl', context('gpt-6.2-sol'), codex(1000+i))
        result = self.report()
        row = self.row(result, 'GPT-6.2 Sol')
        self.assertEqual(row['total'], sum(1000+i for i in range(16)))
        self.assertEqual(row['undetailed'], row['total'])
        self.assertIsNone(row['low'])
        self.assertEqual(row['basis'], '无明细 · 未定价')
        self.assertEqual(result['low'], 0)
        self.assertEqual(result['coverage'], 0)
        self.assertEqual(sum(p[4] for p in result['series'].values()), row['total'])

    def test_detailed_part_of_a_mixed_model_is_priced(self):
        self.write('.codex/sessions/a.jsonl', context('gpt-6.2-sol'), codex(5000))
        self.write('.codex/sessions/b.jsonl', context('gpt-6.2-sol'), codex(1_100_000, 1_000_000, 0, 100_000, NOW.isoformat()))
        row = self.row(self.report(), 'GPT-6.2 Sol')
        self.assertEqual((row['total'], row['undetailed']), (1_105_000, 5000))
        self.assertAlmostEqual(row['low'], 2*2+1.5)  # One request above 272K input tokens.

    def test_details_that_contradict_the_total_are_not_priced(self):
        self.write('.codex/sessions/a.jsonl', context('gpt-6.2-sol'), codex(100, 10, 90, 5))
        row = self.row(self.report(), 'GPT-6.2 Sol')
        self.assertEqual((row['total'], row['undetailed'], row['low']), (100, 100, None))


class BadRecords(Case):
    def test_damaged_records_do_not_stop_the_scan(self):
        good = claude('good')
        broken = claude('bad')
        broken['message']['usage'] = {'input_tokens': 'many', 'output_tokens': None}
        self.write('.claude/projects/p/a.jsonl', good, broken, '{"input_tokens" "output_tokens" broken',
                   '["input_tokens","output_tokens"]', dict(type='assistant', message='"input_tokens"', output_tokens=1))
        self.write('.codex/sessions/a.jsonl', context('gpt-6-luna'), '{"token_count" broken', dict(type='event_msg', payload=['token_count']),
                   codex(30, 20, 0, 10))
        self.write('.codex/sessions/a.jsonl.zst', 'not a zstd file')
        self.write('.gemini/antigravity/conversations/x.db', 'not a database')
        self.write('.local/share/opencode/opencode.db', 'not a database')
        self.write('.dsh/sessions/a.zstd', 'not a zstd file')
        result = self.report()
        self.assertEqual(result['total'], 135+30)
        self.assertGreaterEqual(result['skipped']['records'], 2)
        self.assertGreaterEqual(result['skipped']['files'], 2)

    def test_damaged_antigravity_row_is_skipped(self):
        path = self.home/'.gemini/antigravity/conversations/s.db'
        path.parent.mkdir(parents=True)

        def field(number, value):
            if isinstance(value, int):
                body = b''
                while value > 127:
                    body, value = body+bytes([value & 127 | 128]), value >> 7
                return tag(number, 0)+body+bytes([value])
            return tag(number, 2)+bytes([len(value)])+value

        def tag(number, kind):
            key = number*8+kind
            return bytes([key]) if key < 128 else bytes([key & 127 | 128, key >> 7])
        usage = field(2, 100)+field(5, 50)+field(3, 25)
        data = field(1, field(4, usage)+field(19, b'gemini-4-neon'))
        db = sqlite3.connect(path)
        db.execute('CREATE TABLE gen_metadata(idx,data)')
        db.executemany('INSERT INTO gen_metadata VALUES(?,?)', [(0, b'\xff\xff'), (1, data), (2, None)])
        db.commit()
        db.close()
        result = self.report()
        row = self.row(result, 'Gemini 4 Neon')
        self.assertEqual(row['total'], 175)
        self.assertAlmostEqual(row['low'], (100*3+50*.15+25*15)/1e6)
        self.assertEqual(result['skipped']['records'], 2)

    def test_empty_home(self):
        result = self.report()
        self.assertEqual(result['total'], 0)
        self.assertIn(['Claude Code', '.claude/projects', None], result['probes'])


class ModelNames(unittest.TestCase):
    def test_effort_suffix_maps_only_to_a_known_base(self):
        self.assertEqual(display('claude-opus-5-5-high'), 'Claude Opus 5.5')
        self.assertEqual(display('gpt-6.3-astra-xhigh'), 'GPT-6.3 Astra')
        self.assertEqual(display('claude-haiku-5-5-20261001'), 'Claude Haiku 5.5')
        self.assertEqual(display('gemini-4-neon'), 'Gemini 4 Neon')
        self.assertEqual(display('gemini-4-hydrogen-tiered-high'), 'Gemini 4 Hydrogen Tiered High')
        for name in ('somebody-else-high', 'gpt-5.1-codex-max', 'gmodel', 'claude-opus-5-5-fast'):
            self.assertEqual(display(name), name)

    def test_prices(self):
        case = Case()
        case.setUp()
        self.addCleanup(case.doCleanups)
        case.write('.claude/projects/p/a.jsonl', claude('a', 'claude-opus-5-5-high', (10**6, 0, 0, 0)),
                   claude('b', 'deepseek-flash', (10**6, 0, 0, 0)), claude('c', 'mystery-high', (10**6, 0, 0, 0)))
        result = case.report()
        self.assertEqual(case.row(result, 'Claude Opus 5.5')['low'], 4)
        flash = case.row(result, 'DeepSeek Flash')
        self.assertEqual((flash['low'], flash['high']), (.15, .3))
        self.assertIsNone(case.row(result, 'mystery-high')['low'])


class ClaudeLocations(Case):
    def test_every_known_folder_is_read_once(self):
        self.write('.claude/projects/p/a.jsonl', claude('a'))
        self.write('.config/claude/projects/p/b.jsonl', claude('b'))
        self.write('.claude_personal/projects/p/c.jsonl', claude('c', entrypoint='t3-code'))
        self.write('elsewhere/projects/p/d.jsonl', claude('d'), claude('a'))
        self.write('from-t3/projects/p/e.jsonl', claude('e'))
        self.write('.t3/userdata/settings.json', dict(providerInstances=dict(x=dict(config=dict(homePath=str(self.home/'from-t3'))))))
        (self.home/'.claude-link').symlink_to(self.home/'.claude')
        result = self.report(CLAUDE_CONFIG_DIR=str(self.home/'elsewhere'))
        self.assertEqual(result['clients']['Claude Code']['files'], 4)  # The repeated message adds no new source file.
        self.assertEqual(result['total'], 5*135)
        self.assertEqual(result['via'], {'Claude Code': 135})
        self.assertTrue(result['detected']['T3 Code'])

    def test_desktop_sessions_and_ledger_are_not_counted_twice(self):
        base = APPS+'/Claude/local-agent-mode-sessions/a/b/'
        self.write(base+'local_1/.claude/projects/-sessions-x/s.jsonl', claude('a'))
        use = dict(inputTokens=10, cacheReadTokens=100, cacheWriteTokens=5, outputTokens=20)
        ts = int(NOW.timestamp()*1000)
        self.write(base+'usage-ledger/day.ndjson', dict(ts=ts+2000, models={'claude-opus-5-5': use}),
                   dict(ts=ts+600_000, models={'claude-opus-5-5': use}))
        result = self.report()
        self.assertEqual(result['clients']['Claude Desktop']['read'], 200)
        self.assertEqual(result['total'], 270)

    def test_t3_code_does_not_add_a_second_count(self):
        self.write('.codex/sessions/a.jsonl', context('gpt-6-luna', originator='T3 Code'), codex(30, 20, 0, 10))
        self.write('.codex_work/sessions/a.jsonl', context('gpt-6-luna', originator='T3 Code'), codex(30, 20, 0, 10))
        self.write('.t3/userdata/state.sqlite', 'ignored')
        result = self.report()
        self.assertEqual(result['total'], 30)
        self.assertEqual(result['via'], {'Codex': 30})

    def test_kiro_is_reported_but_never_estimated(self):
        self.write('.kiro/sessions/cli/a.jsonl', dict(kind='AssistantMessage', data=dict(content='hello '*500)))
        result = self.report()
        self.assertTrue(result['detected']['Kiro'])
        self.assertEqual((result['total'], result['clients']), (0, {}))


class History(Case):
    """Counts stay when a client deletes, rewrites, extends or compresses its logs."""
    def test_deleted_logs_stay_counted(self):
        a = self.write('.claude/projects/p/a.jsonl', claude('a'), claude('b'))
        self.write('.claude/projects/p/b.jsonl', claude('c'))
        before = self.report()
        a.unlink()
        after = self.report()
        self.assertEqual((before['total'], after['total']), (3*135, 3*135))
        self.assertEqual(before['series'], after['series'])
        self.assertEqual(after['kept'], {'files': 1, 'tokens': 270})

    def test_only_new_lines_are_read_and_nothing_is_counted_twice(self):
        path = self.write('.claude/projects/p/a.jsonl', claude('a'))
        self.assertEqual(self.report()['total'], 135)
        # A line that is still being written counts once it is complete, and only once.
        line = json.dumps(claude('b'), separators=(',', ':'))
        with path.open('a') as stream:
            stream.write(line[:60])
        self.assertEqual(self.report()['total'], 135)
        with path.open('a') as stream:
            stream.write(line[60:])
        self.assertEqual(self.report()['total'], 270)
        with path.open('a') as stream:
            stream.write('\n'+line+'\n'+json.dumps(claude('c'), separators=(',', ':'))+'\n')
        self.assertEqual(self.report()['total'], 3*135)

    def test_codex_running_totals_continue_across_scans(self):
        path = self.write('.codex/sessions/a.jsonl', context('gpt-6-luna', cwd=str(self.home/'code/app')), codex(30, 20, 0, 10))
        self.assertEqual(self.report()['total'], 30)
        later = codex(50, 35, 0, 15, (NOW+datetime.timedelta(minutes=5)).isoformat())
        with path.open('a') as stream:
            stream.write(json.dumps(later, separators=(',', ':'))+'\n')
        result = self.report()
        self.assertEqual(result['total'], 50)
        self.assertEqual(result['cube']['projects'], ['~/code/app'])
        # The same session in the archive, then the original is gone.
        target = self.home/'.codex/archived_sessions/a.jsonl'
        target.parent.mkdir(parents=True)
        path.rename(target)
        self.assertEqual(self.report()['total'], 50)

    def test_rewritten_log_keeps_the_old_records(self):
        self.write('.claude/projects/p/a.jsonl', claude('a'), claude('b'))
        self.report()
        self.write('.claude/projects/p/a.jsonl', claude('b'), claude('c', counts=(1, 1, 1, 1)))
        self.assertEqual(self.report()['total'], 2*135+4)

    def test_damaged_history_is_replaced(self):
        self.write('.claude/projects/p/a.jsonl', claude('a'))
        Path(self.env['MONITOR_HISTORY']).write_text('not a database, just text that is long enough to look like a header')
        self.assertEqual(self.report()['total'], 135)

    def test_no_conversation_text_is_stored(self):
        record = claude('a')
        record['message']['content'] = [dict(type='text', text='private words')]
        self.write('.claude/projects/p/a.jsonl', record)
        self.report()
        sys.path.insert(0, str(ROOT))
        import logs
        with contextlib.closing(sqlite3.connect(self.env['MONITOR_HISTORY'])) as db:
            for row in db.execute('SELECT * FROM parsed'):
                text = ' '.join(str(logs.unpack(v) if isinstance(v, bytes) else v) for v in row)
                self.assertNotIn('private words', text)


class Projects(Case):
    def test_subfolders_and_worktrees_belong_to_the_repository(self):
        app = self.home/'code/app'
        (app/'.git').mkdir(parents=True)
        (app/'web').mkdir()
        self.write('.claude/projects/p/a.jsonl', claude('a', cwd=str(app)))
        self.write('.claude/projects/p/b.jsonl', claude('b', cwd=str(app/'web')))
        self.write('.claude/projects/p/c.jsonl', claude('c', cwd=str(app/'.claude/worktrees/x/web')))
        self.write('.claude/projects/p/d.jsonl', claude('d'))
        cube = self.report()['cube']
        found = {}
        for _, _, project, _, read, other, *_ in cube['facts']:
            name = cube['projects'][project]
            found[name] = found.get(name, 0)+read+other
        self.assertEqual(found, {'~/code/app': 3*135, '': 135})


class Systems(Case):
    """Differences between macOS, Windows and Linux that can be checked anywhere."""
    def test_system_clock_knows_daylight_saving_time(self):
        code = ('import datetime as d, system; z = system.SystemZone(); u = d.timezone.utc\n'
                'for m in (1, 7): t = d.datetime(2026, m, 5, 23, 30, tzinfo=u).astimezone(z); print(t.isoformat(), t == d.datetime(2026, m, 5, 23, 30, tzinfo=u))')
        if os.name == 'nt':
            self.skipTest('TZ is not used on Windows')
        done = subprocess.run([sys.executable, '-B', '-c', code], cwd=ROOT, env={**self.env, 'TZ': 'America/New_York'}, capture_output=True, text=True)
        self.assertEqual(done.stdout.splitlines(), ['2026-01-05T18:30:00-05:00 True', '2026-07-05T19:30:00-04:00 True'], done.stderr)

    def test_hours_follow_the_clock_of_the_computer(self):
        self.write('.claude/projects/p/a.jsonl', claude('a'))
        found = {zone: next(iter(self.report(MONITOR_TZ=zone)['series'])) for zone in (('UTC', 'Asia/Tokyo') if os.name != 'nt' else ())}
        local = next(iter(self.report()['series']))
        self.assertEqual(local, NOW.astimezone().isoformat()[:13])
        for zone, hour in found.items():
            moment = NOW+datetime.timedelta(hours=9 if zone == 'Asia/Tokyo' else 0)
            self.assertEqual(hour, moment.isoformat()[:13])

    def test_windows_folders_in_logs_are_understood(self):
        self.write('.claude/projects/p/a.jsonl', claude('a', cwd='d:\\work\\app\\'))
        self.write('.claude/projects/p/b.jsonl', claude('b', cwd='D:\\work\\app\\.claude\\worktrees\\x\\web'))
        self.write('.claude/projects/p/c.jsonl', claude('c', cwd='relative/folder'))
        self.assertEqual(sorted(self.report()['cube']['projects']), ['', 'D:/work/app'])

    def test_desktop_sessions_are_found_in_the_app_folder(self):
        code = 'import system; print(*[p.as_posix() for p in system.app_folders("Claude")], sep="\\n")'
        (self.home/'AppData/Local/Packages/Claude_abc/LocalCache/Roaming/Claude').mkdir(parents=True)
        found = subprocess.run([sys.executable, '-B', '-c', code], cwd=ROOT, env=self.env, capture_output=True, text=True).stdout.split('\n')[:-1]
        self.assertEqual(len(found), 2 if os.name == 'nt' else 1)
        for n, folder in enumerate(found):
            place = Path(folder)/'local-agent-mode-sessions'/('s'*60)/('t'*60)/'.claude/projects'/('p'*60)/f'{n}.jsonl'
            long = '\\\\?\\' if os.name == 'nt' else ''
            os.makedirs(long+str(place.parent))
            with open(long+str(place), 'w') as stream:
                stream.write(json.dumps(claude(f'm{n}'))+'\n')
        result = self.report()
        self.assertEqual(result['total'], 135*len(found))
        self.assertEqual(list(result['clients']), ['Claude Desktop'])


class Prices(Case):
    def test_usage_is_priced_with_the_rate_of_its_day(self):
        use = dict(input=10**6, read=0, write5=0, write60=0, output=0, adjustment=0, total=10**6)
        hours = {day+'T10': [['Gemini 3.8 Flash', '', None, 'Antigravity', use]] for day in ('2026-12-31', '2027-01-01')}
        source = dict(stamp='2027-01-02T00:00:00+08:00', cutoff='', zone='UTC+8', rows=[dict(model='Gemini 3.8 Flash')], hourly=hours,
                      loose=[['Gemini 3.8 Flash', '', None, 'Antigravity', use]], undated=10**6, codex={}, codexFiles={}, clients={}, skipped={},
                      probes=[], via={}, detected={}, kept={}, audit={}, periods={'1': [[['Gemini 3.8 Flash', '', '2027-01-01', use]], []]})
        raw = subprocess.run([sys.executable, '-B', 'estimate.py'], input=json.dumps(source).encode(), check=True, stdout=subprocess.PIPE, cwd=ROOT).stdout
        result = json.loads(raw)
        self.assertEqual([result['series'][h][3] for h in sorted(result['series'])], [.75, 1.5])
        self.assertEqual(result['low'], .75+1.5+.75)
        self.assertEqual(result['periods']['1'][0]['Gemini 3.8 Flash'][3], 1.5)
        self.assertIn('2027-01-01', [r.get('since') for r in result['rates']])


class Budgets(unittest.TestCase):
    def report(self, today, earlier=0):
        return dict(stamp='2026-12-17T12:00:00+08:00', series={'2026-12-17T09': [0, 0, today, 0, 0], '2026-12-10T09': [0, 0, earlier, 0, 0]})

    def test_each_level_is_reported_once(self):
        import glance
        settings = {**glance.DEFAULTS, 'daily': 10, 'sent': {}}
        self.assertEqual(glance.alerts(self.report(5), settings), [])
        self.assertEqual([a[:2] for a in glance.alerts(self.report(8.5), settings)], [('daily', 80)])
        self.assertEqual(glance.alerts(self.report(9), settings), [])
        self.assertEqual([a[:2] for a in glance.alerts(self.report(12), settings)], [('daily', 100)])
        self.assertEqual(glance.alerts(self.report(12), settings), [])
        settings['daily'] = 5  # A new limit may report again.
        self.assertEqual([a[:2] for a in glance.alerts(self.report(12), settings)], [('daily', 100)])

    def test_forecast(self):
        import glance
        state = glance.budget(self.report(1, 14), glance.DEFAULTS)
        # 14 USD over the last seven days is 2 a day: 15 so far, 1 left today, 14 days at 2.
        self.assertEqual((state['month'], state['pace'], state['forecast']), (15, 2, 44))

    def test_settings_accept_only_sensible_values(self):
        import glance
        self.assertEqual(glance.clean({'daily': 5, 'lang': 'en', 'notify': False}), {'daily': 5.0, 'lang': 'en', 'notify': False})
        for bad in ({'daily': -1}, {'daily': True}, {'monthly': 'x'}, {'monthly': float('nan')}, {'lang': 'fr'}, {'notify': 1}, {'path': '/'}):
            with self.assertRaises(ValueError):
                glance.clean(bad)


class EndToEnd(Case):
    def test_server_reaches_a_live_snapshot(self):
        self.write('.codex/sessions/a.jsonl', context('gpt-6.2-sol'), codex(1000))
        self.write('.claude/projects/p/a.jsonl', claude('a'))
        app = self.home/'app'
        shutil.copytree(ROOT, app, ignore=shutil.ignore_patterns('.git', 'tests', '*.sqlite*', '__pycache__'))
        with subprocess.Popen([sys.executable, '-B', 'server.py', '--port', '0', '--no-menubar'], cwd=app, env=self.env,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) as server:
            try:
                url = server.stdout.readline().split()[-1]
                for _ in range(120):
                    with urllib.request.urlopen(url+'/api/snapshot') as answer:
                        state = json.load(answer)
                    if state['phase'] in ('live', 'error'):
                        break
                    time.sleep(.25)
                self.assertEqual(state['phase'], 'live')
                self.assertEqual(state['snapshot']['total'], 1135)
                with urllib.request.urlopen(url+'/api/snapshot?have='+urllib.parse.quote(state['stamp'])) as answer:
                    self.assertIsNone(json.load(answer)['snapshot'])
                with urllib.request.urlopen(url+'/api/glance') as answer:
                    glance = json.load(answer)
                    # The installer stops a running copy only when it names itself.
                    self.assertEqual((glance['app'], glance['pid']), ('AI Token Monitor', server.pid))
                    self.assertEqual(glance['day']['tokens'], sum(sum(p[:2]) for h, p in state['snapshot']['series'].items() if h[:10] == state['stamp'][:10]))
                self.check_settings(url)
                for page in ('/', '/models', '/projects', '/sources', '/pricing', '/trends', '/activity', '/audit'):
                    with urllib.request.urlopen(url+page) as answer:
                        self.assertEqual(answer.status, 200)
            finally:
                server.terminate()


    def check_settings(self, url):
        def post(body, **headers):
            request = urllib.request.Request(url+'/api/settings', data=json.dumps(body).encode(), headers={'Content-Type': 'application/json', **headers})
            try:
                with urllib.request.urlopen(request) as answer:
                    return answer.status
            except urllib.error.HTTPError as error:
                error.close()
                return error.code
        self.assertEqual(post({'monthly': 50, 'notify': False}, Origin=url), 200)
        self.assertEqual(post({'monthly': 60}, Origin='http://example.com'), 403)
        self.assertEqual(post({'monthly': 60}, **{'Content-Type': 'text/plain'}), 400)
        self.assertEqual(post({'unknown': 1}), 400)
        self.assertEqual(json.loads((self.home/'app/settings.json').read_text(encoding='utf-8'))['monthly'], 50)


@unittest.skipUnless(sys.platform == 'darwin', 'macOS installer')
class Installer(Case):
    """launchctl is a stub. The real login item is never touched."""
    def setUp(self):
        super().setUp()
        tools = self.home/'bin'
        tools.mkdir()
        (tools/'launchctl').write_text('#!/bin/sh\necho "$@" >> "$HOME/calls"\n'
                                       '[ "$1" = bootstrap ] && [ -f "$HOME/fail" ] && grep -q names.py "$HOME/fail" && [ -f "$HOME/Library/Application Support/AI Token Monitor/names.py" ] && exit 5\nexit 0\n')
        (tools/'launchctl').chmod(0o755)
        self.env['PATH'] = str(tools)+':'+self.env['PATH']
        self.app = self.home/'Library/Application Support/AI Token Monitor'
        self.plist = self.home/'Library/LaunchAgents/local.ai-token-monitor.plist'

    def old_version(self):
        self.app.mkdir(parents=True)
        (self.app/'server.py').write_text('old')
        (self.app/'sampling-history.sqlite3').write_text('history')
        self.plist.parent.mkdir(parents=True)
        self.plist.write_bytes(plistlib.dumps(dict(Label='local.ai-token-monitor', EnvironmentVariables={'PATH': '/kept'},
                                                   ProgramArguments=['python3', '-B', str(self.app/'server.py')])))

    def run_install(self, **env):
        return subprocess.run([sys.executable, '-B', 'install.py'], cwd=ROOT, env={**self.env, **env}, capture_output=True, text=True)

    def test_upgrade_keeps_history_and_adds_custom_folder(self):
        self.old_version()
        done = self.run_install(CLAUDE_CONFIG_DIR='/custom')
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual((self.app/'server.py').read_bytes(), (ROOT/'server.py').read_bytes())
        self.assertEqual((self.app/'sampling-history.sqlite3').read_text(encoding='utf-8'), 'history')
        self.assertEqual(next(self.app.glob('previous-*/server.py')).read_text(encoding='utf-8'), 'old')
        self.assertEqual(plistlib.loads(self.plist.read_bytes())['EnvironmentVariables'], {'PATH': '/kept', 'CLAUDE_CONFIG_DIR': '/custom'})

    def test_failed_upgrade_restores_the_old_version(self):
        self.old_version()
        before = self.plist.read_bytes()
        (self.home/'fail').write_text('names.py')
        self.assertNotEqual(self.run_install().returncode, 0)
        self.assertEqual((self.app/'server.py').read_text(encoding='utf-8'), 'old')
        self.assertFalse((self.app/'names.py').exists())
        self.assertEqual(self.plist.read_bytes(), before)

    def test_foreign_login_item_is_left_alone(self):
        self.old_version()
        self.plist.write_bytes(plistlib.dumps(dict(Label='local.ai-token-monitor', ProgramArguments=['/other'])))
        self.assertNotEqual(self.run_install().returncode, 0)
        self.assertEqual((self.app/'server.py').read_text(encoding='utf-8'), 'old')


class Pages(unittest.TestCase):
    def test_every_served_file_is_installed_and_every_link_is_served(self):
        import re
        root = Path(__file__).resolve().parent.parent
        server = (root/'server.py').read_text(encoding='utf-8')
        listed = re.search(r'files = """(.*?)"""', (root/'install.py').read_text(encoding='utf-8'), re.S).group(1).split()
        served = {p.name for p in root.iterdir() if p.suffix in ('.html', '.js', '.css')}
        self.assertEqual(served, {n for n in listed if not n.endswith(('.py', '.swift'))})
        for page in root.glob('*.html'):
            for link in re.findall(r'(?:src|href)="(/[^"?]*)"', page.read_text(encoding='utf-8')):
                self.assertIn('"'+link+'"', server, page.name)


    def test_every_chinese_text_has_an_english_one(self):
        import re
        from html.parser import HTMLParser
        chinese = re.compile('[\u4e00-\u9fff]')
        known = set(re.findall(r'"((?:[^"\\\\]|\\\\.)*)": "', (ROOT/'i18n.js').read_text(encoding='utf-8')))
        needed = set()

        class Reader(HTMLParser):
            def handle_starttag(self, tag, attrs):
                needed.update(value for _, value in attrs if value)

            def handle_data(self, data):
                needed.add(data.strip())
        for page in ROOT.glob('*.html'):
            Reader().feed(page.read_text(encoding='utf-8'))
        for script in ROOT.glob('*.js'):
            if script.name != 'i18n.js':
                needed.update(re.findall(r'"([^"\n]*)"', script.read_text(encoding='utf-8')))
        for name in ('estimate.py', 'audit.py'):
            needed.update(re.findall(r"'([^'\n]*)'", (ROOT/name).read_text(encoding='utf-8')))
        missing = {text for text in needed if chinese.search(text)}-known-{' 亿', ' 万', '中', '请选择先后两次不同采样', '找不到所选采样'}
        self.assertEqual(missing, set())


if __name__ == '__main__':
    unittest.main()
