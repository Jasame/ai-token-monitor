"""Local usage history. Every log file is parsed once, later scans read only what was added.

The parsed counters stay here after a client deletes its logs, so totals do not shrink.
Stored per file: counters, model names, times, message ids and the project folder. Never any conversation text.
"""
import hashlib
import json
import os
import shutil
import sqlite3
import subprocess
import time
import zlib
from collections import Counter
from contextlib import contextmanager
from pathlib import Path

from system import QUIET, reach

try:
    from compression import zstd  # Python 3.14 and later
except ImportError:
    zstd = None

PARSER = 1  # Raise this when a parser changes. Files that still exist are then read again.
DB = Path(os.environ.get('MONITOR_HISTORY') or Path(__file__).with_name('usage-history.sqlite3'))
BAD = (ValueError, TypeError, AttributeError, KeyError, IndexError, OverflowError, RecursionError)
TAIL = 4096
OLDER = '\x1f'  # Separates a path from the time at which its content was replaced.
pack = lambda value: zlib.compress(json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode(), 1)
unpack = lambda blob: json.loads(zlib.decompress(blob))


class Broken(Exception):
    """A compressed log ends early or is damaged. What was read before still counts."""


@contextmanager
def unpacked(path):
    """The lines of a zstd file, through the zstd program or Python's own module."""
    if shutil.which('zstd') or not zstd:
        with subprocess.Popen(['zstd', '-dc', '--', reach(path)], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, **QUIET) as proc:
            yield proc.stdout
            if proc.wait():
                raise Broken
    else:
        try:
            with zstd.open(reach(path)) as stream:
                yield stream
        except (zstd.ZstdError, EOFError) as error:
            raise Broken from error


class Entry:
    """One file: its events, the folder the session started in, and whether the file still exists."""
    __slots__ = ('path', 'client', 'events', 'project', 'digest', 'live')

    def __init__(self, path, client, events, project, digest, live):
        self.path, self.client, self.events, self.project, self.digest, self.live = Path(path), client, events, project, digest, live


class Store:
    def __init__(self, path=DB):
        self.skipped = Counter()
        self.kept = Counter()
        self.read_bytes = 0
        self.dirty = 0
        try:
            self.db = self.open(path)
        except sqlite3.Error:
            # A damaged history must not stop the monitor. Set it aside and start a new one.
            try:
                os.replace(path, f'{path}.damaged-{int(time.time())}')
                self.db = self.open(path)
            except (OSError, sqlite3.Error):
                self.db = self.open(':memory:')
        self.known = {row[0]: row[1:] for row in self.db.execute(
            'SELECT path,kind,client,parser,size,mtime,inode,offset,tail,state,digest,skipped FROM parsed')}

    @staticmethod
    def open(path):
        db = sqlite3.connect(path, timeout=15)
        try:
            Store.prepare(db)
        except sqlite3.Error:
            db.close()  # Windows cannot rename a file that is still open.
            raise
        return db

    @staticmethod
    def prepare(db):
        db.execute("""CREATE TABLE IF NOT EXISTS parsed(path TEXT PRIMARY KEY, kind TEXT NOT NULL, client TEXT NOT NULL, parser INTEGER,
            size INTEGER, mtime INTEGER, inode INTEGER, offset INTEGER, tail TEXT, state TEXT, digest TEXT, skipped TEXT,
            events BLOB NOT NULL, extra BLOB NOT NULL)""")
        db.execute('CREATE INDEX IF NOT EXISTS parsed_kind ON parsed(kind)')
        db.commit()

    def save(self, path, *values):
        self.db.execute('INSERT OR REPLACE INTO parsed VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)', (path, *values))
        self.known[path] = values[:11]
        self.dirty += 1
        if self.dirty >= 200:
            self.commit()

    def commit(self):
        """Commit in steps, so a first scan that is cut off continues where it stopped."""
        self.db.commit()
        self.dirty = 0

    def blobs(self, path):
        events, extra = self.db.execute('SELECT events,extra FROM parsed WHERE path=?', (path,)).fetchone()
        return unpack(events), unpack(extra)

    def entry(self, path, live=True):
        row = self.known[path]
        events, extra = self.blobs(path)
        self.skipped.update(json.loads(row[10]))
        return Entry(path.split(OLDER)[0], row[1], events+extra, json.loads(row[8]).get('cwd'), row[9], live)

    @staticmethod
    def signature(path):
        info = os.stat(reach(path))
        wal = 0
        if path.endswith('.db'):
            try:
                wal = os.stat(reach(path+'-wal')).st_mtime_ns
            except OSError:
                pass
        return info.st_size, max(info.st_mtime_ns, wal), info.st_ino & (1 << 63)-1  # SQLite holds 63 bits.

    def file(self, kind, client, path, needles, parse, fold=None, digest=False, replace=False):
        """Return the entry of a line based log. parse(record, state) gives one event or None."""
        path = str(path)
        try:
            size, mtime, inode = self.signature(path)
        except OSError:
            return self.entry(path, False) if path in self.known else None
        row = self.known.get(path)
        if row and row[2] == PARSER and (size, mtime, inode) == row[3:6]:
            if digest and row[9] is None and time.time()-mtime/1e9 > 600:
                self.rehash(path)
            return self.entry(path)
        packed = path.endswith(('.zst', '.zstd'))
        state, events, offset, skipped, whole = {}, [], 0, Counter(), hashlib.sha256() if digest else None
        if row and row[2] == PARSER and not packed and size >= row[6] and self.same_start(path, row[6], row[7]):
            events, _ = self.blobs(path)
            offset, state, skipped, whole = row[6], json.loads(row[8]), Counter(json.loads(row[10])), None
        elif row and not packed and not replace and row[2] == PARSER:
            # Rewritten in place. Keep what it said before, repeated records are counted once later.
            older = f'{path}{OLDER}{time.time_ns()}'
            self.db.execute('UPDATE OR REPLACE parsed SET path=? WHERE path=?', (older, path))
            self.known[older] = self.known.pop(path)
        extra, last = [], b''

        def take(line, state, target, final):
            if not any(n in line for n in needles):
                return
            try:
                record = json.loads(line) if parse.json else line
                if parse.json and not isinstance(record, dict):
                    return
                event = parse(record, state)
                if event is not None:
                    target.append(event)
            except BAD:
                if final:
                    skipped['records'] += 1
        try:
            if packed:
                with unpacked(path) as lines:
                    for line in lines:
                        if whole:
                            whole.update(line)
                        take(line, state, events, True)
                offset = size
            else:
                with open(reach(path), 'rb') as stream:
                    stream.seek(offset)
                    for line in stream:
                        self.read_bytes += len(line)
                        if whole:
                            whole.update(line)
                        if line.endswith(b'\n'):
                            offset += len(line)
                            last = (last+line)[-TAIL:]
                            take(line, state, events, True)
                        else:
                            # A client may still be writing this line. Use it if it is complete, read it again next time.
                            take(line, dict(state), extra, False)
        except Broken:
            skipped['files'] += 1
            offset = size
        except FileNotFoundError:
            self.skipped['zstd' if packed and os.path.exists(reach(path)) else 'files'] += 1
            return self.entry(path) if path in self.known else None
        except OSError:
            self.skipped['files'] += 1
            return self.entry(path) if path in self.known else None
        if fold:
            events = fold(events)
        tail = '' if packed else self.tail(path, offset)
        self.save(path, kind, client, PARSER, size, mtime, inode, offset, tail, json.dumps(state), whole.hexdigest() if whole else None,
                  json.dumps(skipped), pack(events), pack(extra))
        return self.entry(path)

    def table(self, kind, client, path, load):
        """Return the entry of a small database. It is read again only after it changed."""
        path = str(path)
        try:
            sign = self.signature(path)
        except OSError:
            return self.entry(path, False) if path in self.known else None
        row = self.known.get(path)
        if not row or row[2] != PARSER or sign != row[3:6]:
            skipped = Counter()
            events = load(Path(path), skipped)
            if skipped['files'] and row:
                # Locked or damaged right now. Keep the last good reading and try again next time.
                self.skipped['files'] += 1
                return self.entry(path)
            self.save(path, kind, client, PARSER, *sign, sign[0], '', '{}', None, json.dumps(skipped), pack(events), pack([]))
        return self.entry(path)

    def gone(self, kind, live):
        """Entries of files that no longer exist or were rewritten."""
        live = {str(p) for p in live}
        for path in sorted(p for p, row in self.known.items() if row[0] == kind and p not in live):
            yield self.entry(path, False)

    @staticmethod
    def tail(path, offset):
        with open(reach(path), 'rb') as stream:
            stream.seek(max(0, offset-TAIL))
            return hashlib.sha256(stream.read(min(TAIL, offset))).hexdigest()

    def same_start(self, path, offset, tail):
        try:
            return self.tail(path, offset) == tail
        except OSError:
            return False

    def rehash(self, path):
        """Finished files get a checksum once. It proves later that a compressed copy has the same content."""
        digest = hashlib.sha256()
        try:
            with open(reach(path), 'rb') as stream:
                for block in iter(lambda: stream.read(1 << 20), b''):
                    digest.update(block)
        except OSError:
            return
        self.db.execute('UPDATE parsed SET digest=? WHERE path=?', (digest.hexdigest(), path))
        self.known[path] = (*self.known[path][:9], digest.hexdigest(), self.known[path][10])
        self.dirty += 1


def parser(json_lines=True):
    def mark(function):
        function.json = json_lines
        return function
    return mark
