"""Local file contribution history. Store a new version only when its counters change."""
import json
import sqlite3
from pathlib import Path
from contextlib import closing

DB = Path(__file__).with_name('sampling-history.sqlite3')

def connect():
    return sqlite3.connect(DB, timeout=15)

def initialize():
    with closing(connect()) as db, db:
        db.executescript("""
        CREATE TABLE IF NOT EXISTS samples(id INTEGER PRIMARY KEY, stamp TEXT NOT NULL, models TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS files(path TEXT NOT NULL, first INTEGER NOT NULL, until INTEGER, data TEXT NOT NULL,
            PRIMARY KEY(path,first));
        CREATE UNIQUE INDEX IF NOT EXISTS current_file ON files(path) WHERE until IS NULL;
        """)

def save(snapshot, files):
    rows = {r['model']:[r['read'],r['other']] for r in snapshot['rows']}
    check = {m:[0,0] for m in rows}
    for _, models in files.values():
        for model,(read,other) in models.items():
            check[model][0] += read
            check[model][1] += other
    if check != rows:
        raise ValueError('File contributions do not reconcile')
    with closing(connect()) as db, db:
        sample = db.execute('INSERT INTO samples(stamp,models) VALUES(?,?)',
                            (snapshot['stamp'],json.dumps(rows))).lastrowid
        before = dict(db.execute('SELECT path,data FROM files WHERE until IS NULL'))
        for path, data in files.items():
            encoded = json.dumps(data,sort_keys=True,separators=(',',':'))
            previous = before.pop(path,None)
            if previous == encoded:
                continue
            if previous is not None:
                db.execute('UPDATE files SET until=? WHERE path=? AND until IS NULL',(sample,path))
            db.execute('INSERT INTO files VALUES(?,?,NULL,?)',(path,sample,encoded))
        db.executemany('UPDATE files SET until=? WHERE path=? AND until IS NULL',((sample,p) for p in before))

def listing():
    with closing(connect()) as db:
        return list(db.execute('SELECT id,stamp FROM samples ORDER BY id DESC'))

def compare(first,last):
    if first >= last:
        raise ValueError('请选择先后两次不同采样')
    with closing(connect()) as db:
        samples = list(db.execute('SELECT models FROM samples WHERE id IN (?,?) ORDER BY id',(first,last)))
        if len(samples)!=2:
            raise ValueError('找不到所选采样')
        def at(sample):
            return {p:json.loads(d) for p,d in db.execute(
                'SELECT path,data FROM files WHERE first<=? AND (until IS NULL OR until>?)',(sample,sample))}
        old,new = at(first),at(last)
    a,b = [json.loads(row[0]) for row in samples]
    result = {}
    for m in sorted(a.keys() | b.keys()):
        x,y = a.get(m,[0,0]),b.get(m,[0,0])
        result[m] = {'read':y[0]-x[0],'other':y[1]-x[1],'files':[],
                     'scope':'新增统计版本' if m not in a else '本次未检出' if m not in b else ''}

    paired = set()
    for path in sorted(old.keys() | new.keys()):
        if path in paired: continue
        dest = path
        if path not in new and path.endswith('.jsonl') and path+'.zst' not in old and path+'.zst' in new and old[path][0] and old[path][0]==new[path+'.zst'][0]:
            dest = path+'.zst'
            paired.add(dest)
        left = old.get(path,[None,{}])[1]
        right = new.get(dest,[None,{}])[1]
        for m in left.keys() | right.keys():
            x,y = left.get(m,[0,0]),right.get(m,[0,0])
            if x==y and dest==path and (m in left)==(m in right): continue
            kind = '已核实压缩' if dest!=path else '新增计入' if m not in left else '退出计入' if m not in right else '计数变化'
            result[m]['files'].append([kind,path,dest,y[0]-x[0],y[1]-x[1]])
    return result
