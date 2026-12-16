"""Regression tests. All logs here are invented and written to a temporary home folder.

Run from the repository root: python3 -B -m unittest discover -s tests
"""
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
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from names import display  # noqa: E402

NOW = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=2)
STAMP = NOW.isoformat(timespec='milliseconds').replace('+00:00', 'Z')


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
        self.env['HOME'] = str(self.home)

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
        base = 'Library/Application Support/Claude/local-agent-mode-sessions/a/b/'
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


class EndToEnd(Case):
    def test_server_reaches_a_live_snapshot(self):
        self.write('.codex/sessions/a.jsonl', context('gpt-6.2-sol'), codex(1000))
        self.write('.claude/projects/p/a.jsonl', claude('a'))
        app = self.home/'app'
        shutil.copytree(ROOT, app, ignore=shutil.ignore_patterns('.git', 'tests', '*.sqlite*', '__pycache__'))
        with subprocess.Popen([sys.executable, '-B', 'server.py', '--port', '0'], cwd=app, env=self.env,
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
                for page in ('/', '/models', '/sources', '/pricing', '/trends', '/activity', '/audit'):
                    with urllib.request.urlopen(url+page) as answer:
                        self.assertEqual(answer.status, 200)
            finally:
                server.terminate()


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
        self.assertEqual((self.app/'sampling-history.sqlite3').read_text(), 'history')
        self.assertEqual(next(self.app.glob('previous-*/server.py')).read_text(), 'old')
        self.assertEqual(plistlib.loads(self.plist.read_bytes())['EnvironmentVariables'], {'PATH': '/kept', 'CLAUDE_CONFIG_DIR': '/custom'})

    def test_failed_upgrade_restores_the_old_version(self):
        self.old_version()
        before = self.plist.read_bytes()
        (self.home/'fail').write_text('names.py')
        self.assertNotEqual(self.run_install().returncode, 0)
        self.assertEqual((self.app/'server.py').read_text(), 'old')
        self.assertFalse((self.app/'names.py').exists())
        self.assertEqual(self.plist.read_bytes(), before)

    def test_foreign_login_item_is_left_alone(self):
        self.old_version()
        self.plist.write_bytes(plistlib.dumps(dict(Label='local.ai-token-monitor', ProgramArguments=['/other'])))
        self.assertNotEqual(self.run_install().returncode, 0)
        self.assertEqual((self.app/'server.py').read_text(), 'old')


class Pages(unittest.TestCase):
    def test_every_served_file_is_installed_and_every_link_is_served(self):
        import re
        root = Path(__file__).resolve().parent.parent
        server = (root/'server.py').read_text()
        listed = re.search(r'files = """(.*?)"""', (root/'install.py').read_text(), re.S).group(1).split()
        served = {p.name for p in root.iterdir() if p.suffix in ('.html', '.js', '.css')}
        self.assertEqual(served, {n for n in listed if not n.endswith('.py')})
        for page in root.glob('*.html'):
            for link in re.findall(r'(?:src|href)="(/[^"?]*)"', page.read_text()):
                self.assertIn('"'+link+'"', server, page.name)

if __name__ == '__main__':
    unittest.main()
