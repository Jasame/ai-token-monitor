from pathlib import Path
import hashlib
import json,re,collections,sqlite3,subprocess,datetime,zoneinfo,os
from contextlib import closing
from names import display
h=Path.home(); tz=zoneinfo.ZoneInfo('Etc/GMT-8')
scope=[]
skipped=collections.Counter()
probes=[]
via=collections.Counter()
BAD=(ValueError,TypeError,AttributeError,KeyError,IndexError,OverflowError)

def num(value):
    """Read one logged counter. Anything that is not a finite number counts as missing."""
    if isinstance(value,bool) or not isinstance(value,(int,float)) or value!=value or abs(value)>10**15:
        return 0
    return int(value)
def short(p):
    try:return str(p.relative_to(h))
    except ValueError:return str(p)
def distinct(roots):
    """Keep existing folders once, even when one is a link to another."""
    seen_roots=set(); kept=[]
    for root in roots:
        real=os.path.realpath(root)
        if real not in seen_roots and os.path.isdir(real):
            seen_roots.add(real); kept.append(Path(root))
    return kept
def tree(root,*suffixes):
    """List files below root. Folders removed during the scan are ignored."""
    for folder,dirs,names in os.walk(root,onerror=lambda error:None):
        dirs.sort()
        for name in sorted(names):
            if name.endswith(suffixes):yield Path(folder,name)
def lines(p):
    """Yield raw lines of a plain or zstd file. Keep what could be read if the file fails."""
    try:
        if p.suffix in ('.zst','.zstd'):
            with subprocess.Popen(['zstd','-dc','--',str(p)],stdout=subprocess.PIPE,stderr=subprocess.DEVNULL) as proc:
                yield from proc.stdout
                if proc.wait():skipped['files']+=1
        else:
            with p.open('rb') as f:yield from f
    except FileNotFoundError:
        if p.exists():skipped['zstd']+=1
    except OSError:
        skipped['files']+=1
def env_paths(name):
    return [Path(v.strip()).expanduser() for v in os.environ.get(name,'').split(',') if v.strip()]
def t3_homes():
    """Custom Codex and Claude folders named in T3 Code settings. Only homePath values are used."""
    found=[]
    def visit(node):
        if isinstance(node,dict):
            for key,value in node.items():
                if key=='homePath' and isinstance(value,str) and value.strip():found.append(Path(value.strip()).expanduser())
                else:visit(value)
        elif isinstance(node,list):
            for value in node:visit(value)
    for root in (env_paths('T3CODE_HOME') or [h/'.t3']):
        try:visit(json.loads((root/'userdata/settings.json').read_bytes()))
        except (OSError,ValueError,RecursionError):pass
    return found
totals=collections.defaultdict(collections.Counter)
sources=collections.defaultdict(collections.Counter)
client_models=collections.defaultdict(lambda: collections.defaultdict(collections.Counter))
client_paths=collections.defaultdict(set)
target=set()
hourly=collections.defaultdict(lambda: collections.defaultdict(collections.Counter))
undated=0

anchor = datetime.datetime.now(tz)
midnight = anchor.replace(hour=0, minute=0, second=0, microsecond=0)
windows = {}
for days in (1, 7, 30):
    start = midnight - datetime.timedelta(days=days-1)
    offset = datetime.timedelta(days=days)
    windows[str(days)] = [(start, anchor), (start-offset, anchor-offset)]
periods = collections.defaultdict(lambda: collections.defaultdict(collections.Counter))
files = collections.defaultdict(lambda: collections.defaultdict(collections.Counter))
digests = {}

def moment_of(stamp):
    if isinstance(stamp, (int, float)):
        if stamp <= 0:
            return None
        seconds = stamp / 1000 if stamp >= 10**11 else stamp
        try:
            moment = datetime.datetime.fromtimestamp(seconds, tz)
        except (ValueError, OverflowError, OSError):
            return None
    elif isinstance(stamp, str) and len(stamp) > 10:
        try:
            moment = datetime.datetime.fromisoformat(stamp.replace('Z', '+00:00'))
        except ValueError:
            return None
        try:
            moment = moment.astimezone(tz) if moment.tzinfo else moment.replace(tzinfo=tz)
        except (ValueError, OverflowError):
            return None
    else:
        return None
    return moment

def usage_hour(stamp):
    moment = moment_of(stamp)
    return moment.isoformat(timespec='hours') if moment else None

def add(source,model,inp,cache,wr5,wr60,out,tu=None,stamp=None, tier='', *, path, signed=False):
    model = display(model) or source+" · 未标明模型"
    inp,cache,wr5,wr60,out=map(num,(inp,cache,wr5,wr60,out))
    parts=inp+cache+wr5+wr60+out
    tu=parts if tu is None else num(tu)
    # A logged total is kept as is. If the details contradict it, only the total is trusted.
    if not signed and (min(inp,cache,wr5,wr60,out)<0 or tu<parts):
        inp=cache=wr5=wr60=out=parts=0
        if tu<=0:
            skipped['records']+=1
            return
    if model not in target:
        if not any((inp,cache,wr5,wr60,out,tu)):
            return
        target.add(model)
        scope.append({'model':model})
    k=(model,tier)
    u=dict(input=inp,read=cache,write5=wr5,write60=wr60,output=out,adjustment=tu-inp-cache-wr5-wr60-out,total=tu)
    client = source.split()[0] if source.startswith(('OpenCode ', 'WorkBuddy ')) else source
    client_paths[client].add(path)
    client_models[client][model].update(u)
    totals[k].update(u)
    sources[client].update(u)
    if model in target:
        counts = files[path][model]
        counts['read'] += cache
        counts['other'] += tu-cache
    if model in target and tu:
        hour=usage_hour(stamp)
        if hour is None:
            global undated
            undated+=tu
        else:
            hourly[hour][k].update(u)
            moment = moment_of(stamp)
            hour_only = stamp == hour
            for interval, bounds in windows.items():
                for side, (start, end) in enumerate(bounds):
                    if start <= moment <= end:
                        if hour_only and moment.replace(minute=0) == end.replace(minute=0,second=0,microsecond=0):
                            continue
                        periods[(interval,side)][k].update(u)
def readonly(p):
    return sqlite3.connect(p.as_uri()+'?mode=ro'+('' if p.with_name(p.name+'-shm').is_file() else '&immutable=1'),uri=True)
def walk(root,needle,suffix='.jsonl'):
    for p in tree(root,suffix):
        for b in lines(p):
            if not any(n in b for n in needle): continue
            try:d=json.loads(b)
            except (ValueError,RecursionError):
                # An unfinished last line is normal while a client is writing.
                if b.endswith(b'\n'):skipped['records']+=1
                continue
            if isinstance(d,dict):yield p,d
def walk_codex(roots, needle):
    for p in [p for suffix in ('.jsonl','.jsonl.zst') for root in roots for p in tree(root,suffix)]:
        digest = hashlib.sha256()
        files[p]
        for b in lines(p):
            digest.update(b)
            if not any(n in b for n in needle):
                continue
            try:d=json.loads(b)
            except (ValueError,RecursionError):
                if b.endswith(b'\n'):skipped['records']+=1
                continue
            if isinstance(d,dict):yield p,d
        digests[p] = digest.hexdigest()
def haiku_tier(model,prompt):
    return 'long' if display(model)=='Claude Haiku 5.5' and prompt>100000 else ''
# Claude Code keeps transcripts below <config folder>/projects. The folder can be moved with
# CLAUDE_CONFIG_DIR, can be ~/.config/claude, and tools such as T3 Code use one folder per account.
claude_homes=[*env_paths('CLAUDE_CONFIG_DIR'),h/'.claude',h/'.config/claude',*sorted(h.glob('.claude[-_.]*')),*t3_homes()]
claude_roots=[('Claude Code',root) for root in distinct(home/'projects' for home in claude_homes)]
# Claude Desktop keeps a config folder inside each local session.
desktop=[h/'Library/Application Support'/folder/'local-agent-mode-sessions' for folder in ('Claude-3p','Claude')]
for root in desktop:
    label='Claude Desktop 3p' if root.parent.name=='Claude-3p' else 'Claude Desktop'
    for folder,dirs,_ in os.walk(root,onerror=lambda error:None):
        dirs[:]=sorted(d for d in dirs if d not in ('node_modules','.git','skills-plugin'))
        if os.path.basename(folder)=='.claude':
            if 'projects' in dirs:claude_roots.append((label,Path(folder,'projects')))
            dirs[:]=[]
claude={}
for client,root in claude_roots:
    for p,d in walk(root,(b'"input_tokens"',b'"output_tokens"')):
        if d.get('type')!='assistant':continue
        try:
            m=d.get('message') or {}; u=m.get('usage'); model=m.get('model')
            if not isinstance(u,dict) or model in ('<synthetic>','synthetic'):continue
            key=(m.get('id'),d.get('requestId')) if m.get('id') and d.get('requestId') else m.get('id') or d.get('requestId') or d.get('uuid')
            if not key:continue
            v=tuple(num(u.get(k)) for k in ('input_tokens','cache_read_input_tokens','cache_creation_input_tokens','output_tokens'))
            previous=claude.get(key)
            stamp=d.get('timestamp') if isinstance(d.get('timestamp'),str) else None
            if previous:
                stamp=min(filter(None, (previous[4], stamp)), default=None)
                if sum(previous[0])>=sum(v):
                    claude[key]=(*previous[:4], stamp, *previous[5:])
                    continue
            claude[key]=v,model,u.get('cache_creation'),p,stamp,client,d.get('entrypoint')
        except BAD:skipped['records']+=1
logged=collections.defaultdict(list)
for (inp,read,write,out),model,details,p,stamp,client,entry in claude.values():
    wr60=min(write,num(details.get('ephemeral_1h_input_tokens')) if isinstance(details,dict) else 0)
    add(client,model,inp,read,write-wr60,wr60,out,stamp=stamp,tier=haiku_tier(model,inp+read+write),path=p)
    if entry=='t3-code':via['Claude Code']+=inp+read+write+out
    logged[(display(model),inp,read,write,out)].append(moment_of(stamp))
desktop_seen=set()
for root in desktop:
    for p,d in walk(root,(b'"inputTokens"',),'.ndjson'):
        if not isinstance(d.get('models'),dict) or not d['models']:
            continue
        key=(p.name,d.get('ts'),json.dumps(d['models'],sort_keys=True))
        if key in desktop_seen:
            continue
        desktop_seen.add(key)
        for model,u in d['models'].items():
            if not isinstance(u,dict):
                skipped['records']+=1
                continue
            inp,read,write,out=[num(u.get(k)) for k in ('inputTokens','cacheReadTokens','cacheWriteTokens','outputTokens')]
            # The ledger and a transcript can describe the same request. Count it once.
            same=logged.get((display(model),inp,read,write,out),[])
            moment=moment_of(d.get('ts'))
            twin=next((i for i,t in enumerate(same) if t and moment and abs((t-moment).total_seconds())<=30),None)
            if twin is not None:
                same.pop(twin)
                continue
            wr60=min(write,num(u.get('cacheWrite1hTokens')))
            add('Claude Desktop 3p' if root.parent.name=='Claude-3p' else 'Claude Desktop',model,inp,read,write-wr60,wr60,out,
                stamp=d.get('ts'),tier=haiku_tier(model,inp+read+write),path=p)
for client,root in claude_roots:
    if client=='Claude Code':probes.append([client,short(root),sum(1 for _ in tree(root,'.jsonl'))])
if not any(c=='Claude Code' for c,_ in claude_roots):probes.append(['Claude Code','.claude/projects',None])
for root in desktop:
    nested=[r for _,r in claude_roots if root in r.parents]
    probes.append(['Claude Desktop',short(root),sum(1 for r in nested for _ in tree(r,'.jsonl'))+sum(1 for _ in tree(root,'.ndjson')) if root.is_dir() else None])

fields=('input_tokens','cached_input_tokens','cache_write_input_tokens','output_tokens','total_tokens')
model=None; prev={}; seen=set(); from_t3=False
codex_homes=[*env_paths('CODEX_HOME'),h/'.codex',*sorted(h.glob('.codex[-_.]*')),*t3_homes()]
codex_roots=distinct(home/folder for home in codex_homes for folder in ('sessions','archived_sessions'))
codex_counts=collections.Counter()
codex_files=collections.defaultdict(set)
for p,d in walk_codex(codex_roots,(b'"turn_context"',b'"session_meta"',b'"token_count"')):
    if p not in prev:prev[p]=(0,)*len(fields);model=None;from_t3=False
    try:
        u=d.get('payload') or {}
        if d.get('type') in ('turn_context','session_meta') and u.get('model'):model=u['model']
        if d.get('type')=='session_meta':from_t3=str(u.get('originator') or '').lower().startswith(('t3code','t3-code','t3 code'))
        if d.get('type')!='event_msg' or u.get('type')!='token_count':continue
        info=(u.get('info') or {}).get('total_token_usage')
        if not info:continue
        curr=tuple(num(info.get(k)) for k in fields)
        last=(u.get('info') or {}).get('last_token_usage') or {}
        last_delta=tuple(num(last.get(k)) for k in fields)
        identity=(str(d.get('timestamp')),curr)
    except BAD:
        skipped['records']+=1
        continue
    before=prev[p];prev[p]=curr
    if before==curr or identity in seen:continue
    seen.add(identity)
    if curr[-1]<before[-1]: before=(0,)*len(fields)
    delta=tuple(c-a for c,a in zip(curr,before))
    portions=[(delta,d.get('timestamp'))]
    if before == (0,)*len(fields):
        if last_delta != delta:
            if last_delta[-1]>0 and all(a>=b>=0 for a,b in zip(delta,last_delta)):
                portions=[(last_delta,d.get('timestamp')),
                          (tuple(a-b for a,b in zip(delta,last_delta)),None)]
            else:
                portions=[(delta,None)]
    for (inp,rd,wr,out,total), stamp in portions:
        single_request = stamp and (inp,rd,wr,out,total) == last_delta
        tier = 'long' if single_request and inp > 272000 else ''
        add('Codex',model,inp-rd-wr,rd,wr,0,out,total,stamp=stamp,tier=tier,path=p)
    total=delta[-1]
    if from_t3:via['Codex']+=total
    codex_counts[(p.suffix,model)]+=total
    codex_files[p.suffix].add(p)
for root in codex_roots:probes.append(['Codex',short(root),sum(1 for _ in tree(root,'.jsonl','.jsonl.zst'))])


def rows_of(p,query):
    """Read one query. A locked or damaged database is skipped and counted."""
    try:
        with closing(readonly(p)) as db:yield from db.execute(query)
    except (sqlite3.Error,OSError):skipped['files']+=1
def varint(b,i):
    n=0;s=0
    while True:
        a=b[i];i+=1;n|=(a&127)<<s;s+=7
        if a<128:return n,i
def pb(b):
    i=0;out={}
    while i<len(b):
        a,i=varint(b,i); k,w=divmod(a,8)
        if w==0:r,i=varint(b,i)
        elif w==2:l,i=varint(b,i);r=b[i:i+l];i+=l
        elif w in (1,5):l=8 if w==1 else 4;r=b[i:i+l];i+=l
        else:raise ValueError()
        out[k]=r
    return out
gem_seen=set()
for flavor,client in [('antigravity','Antigravity'),('antigravity-ide','Antigravity IDE'),('antigravity-cli','Antigravity CLI')]:
    g=h/'.gemini'/flavor/'conversations'
    gem_hours=collections.defaultdict(lambda: collections.defaultdict(set))
    for p,d in walk(g.parent/'brain',(b'"input_tokens"',), 'transcript.jsonl'):
        if d.get('source')!='MODEL' or 'input_tokens' not in d:
            continue
        signature=tuple(d.get(k,0) for k in ('input_tokens','cache_read_tokens','output_tokens'))
        moment=usage_hour(d.get('created_at'))
        if moment:
            gem_hours[p.relative_to(g.parent/'brain').parts[0]][signature].add(moment)
    for p in sorted(g.glob('*.db')):
        for idx,b in rows_of(p,'select idx,data from gen_metadata'):
            key=(p.stem,idx)
            if key in gem_seen:
                continue
            gem_seen.add(key)
    
            try:
                a=pb(b); m=pb(a.get(1,b'')); u=pb(m.get(4,b''))
                inp,rd,out=(u.get(i,0) for i in (2,5,3))
                if not inp+rd+out:continue
                model=m.get(19,b'').decode(errors='replace')
            except BAD:
                skipped['records']+=1
                continue
            hours=gem_hours[p.stem][(inp,rd,out)]
            add(client,model,inp,rd,0,0,out,
                stamp=next(iter(hours)) if len(hours)==1 else None,path=p)
    
oc_path=h/'.local/share/opencode/opencode.db'
if oc_path.is_file():
    ses=collections.defaultdict(collections.Counter)
    tables={row[0] for row in rows_of(oc_path,"select name from sqlite_master where type='table'")}
    for sid,ts,data in rows_of(oc_path,"select session_id,time_created,data from session_message where type='assistant'") if 'session_message' in tables else ():
        try:
            d=json.loads(data); m=(d.get('model') or {}).get('id'); u=d.get('tokens') or {}; cache=u.get('cache') or {}
            inp,rd,wr=num(u.get('input')),num(cache.get('read')),num(cache.get('write')); out=num(u.get('output'))+num(u.get('reasoning'))
        except BAD:
            skipped['records']+=1
            continue
        if inp+rd+wr+out:
            ses[sid].update(input=inp,read=rd,write=wr,output=out)
            add('OpenCode message',m,inp,rd,wr,0,out,stamp=ts,path=oc_path)
            ses[sid].setdefault(('model',m),1)
    for sid,model,inp,rd,wr,out in rows_of(oc_path,'select id,model,tokens_input,tokens_cache_read,tokens_cache_write,tokens_output+tokens_reasoning from session_v2') if {'session_v2','session_message'} <= tables else ():
        seen_session=ses[sid]
        diff=tuple(num(v)-seen_session[k] for k,v in zip(('input','read','write','output'),(inp,rd,wr,out)))
        if not any(diff):continue
        try:name=(json.loads(model) or {}).get('id') if model else None
        except BAD:name=None
        used=[k[1] for k in seen_session if isinstance(k,tuple)]
        add('OpenCode session adjustment',name if used==[name] else None,diff[0],diff[1],diff[2],0,diff[3],path=oc_path,signed=True)

wb=h/'.workbuddy'; seen=set(); wb_project=collections.Counter()
for p,d in walk(wb/'projects',(b'"total_tokens"',)):
    try:
        u=(d.get('message') or {}).get('usage') or {}
        if 'total_tokens' not in u:continue
        key=(str(d.get('sessionId')),str(d.get('id')))
        if key in seen:continue
        seen.add(key)
        inp,rd,wr,out,total=[num(u.get(k)) for k in ('input_tokens','cache_read_input_tokens','cache_creation_input_tokens','output_tokens','total_tokens')]
        model=(d.get('providerData') or {}).get('model')
    except BAD:
        skipped['records']+=1
        continue
    wb_project[(inp,out,total)]+=1
    if total:add('WorkBuddy project',model,inp-rd-wr,rd,wr,0,out,total,stamp=d.get('timestamp'),path=p)
wb_seen=set()
for p in tree(wb/'logs','.log'):
    try:
        if p.stat().st_size>150_000_000:continue
    except OSError:continue
    for b in lines(p):
        if b'"prompt_tokens"' not in b:continue
        def f(k):
            m=re.search(rb'"'+k+rb'"\s*:\s*"([^"]*)"',b)
            return m[1].decode(errors='ignore') if m else ''
        try:inp,out,total=(int(f(k) or 0) for k in (b'prompt_tokens',b'completion_tokens',b'total_tokens'))
        except ValueError:
            skipped['records']+=1
            continue
        k=(inp,out,total); model=f(b'model')
        if not total or k in wb_project or model!='wb-lite':continue
        req=(f(b'conversation_request_id'),f(b'message_id'))
        if req in wb_seen:continue
        wb_seen.add(req)
        add('WorkBuddy title', 'WB Lite',inp,0,0,0,out,total,path=p)

dsh=h/'.dsh/sessions'
for path in tree(dsh,'.zstd'):
    seen_sequences=set()
    model=None
    for line in lines(path):
        if not line.strip():
            continue
        try:
            record=json.loads(line)
            data=record.get('data') or {}
            kind=record.get('type')
            if kind=='request/context':
                model=data.get('model')
            if kind=='assistant/message':
                usage=data.get('usage')
            elif kind=='assistant/attempt':
                usage=next((item['chunk']['usage'] for item in data.get('stream') or []
                            if ((item.get('chunk') or {}).get('usage') or {}).get('totalTokens') is not None),None)
            else:
                continue
            seq=record.get('seq')
            if not usage or not num(usage.get('totalTokens')) or seq in seen_sequences:
                continue
            if seq is not None:
                seen_sequences.add(seq)
            inp,rd,wr,out,total=[num(usage.get(k)) for k in ('inputTokens','cacheReadTokens','cacheWriteTokens','outputTokens','totalTokens')]
        except (*BAD,RecursionError):
            skipped['records']+=1
            continue
        add('DeepSeek Harness',model,inp,rd,wr,0,out,total,stamp=record.get('time'),tier=haiku_tier(model,inp+rd+wr),path=path)
qoder_seen=set()
for p,d in walk(h/'.qoder-cn/projects',(b'"input_tokens"',)):
    if d.get('type')!='assistant':
        continue
    message=d.get('message') if isinstance(d.get('message'),dict) else {}
    usage=message.get('usage') if isinstance(message.get('usage'),dict) else {}
    key=message.get('id') or d.get('uuid')
    if not key or key in qoder_seen:
        continue
    inp,read,write,out=[num(usage.get(k)) for k in ('input_tokens','cache_read_input_tokens','cache_creation_input_tokens','output_tokens')]
    if inp+read+write+out:
        qoder_seen.add(key)
        add('Qoder CN',message.get('model'),inp,read,write,0,out,stamp=d.get('timestamp'),path=p)
stamp=datetime.datetime.now(tz).isoformat(timespec='seconds')
payload={'stamp':stamp,'rows':[{**r,'components':{tier:dict(v) for (model,tier),v in totals.items() if model==r['model']}} for r in scope]}

payload['audit'] = {short(p): [digests.get(p), {m:[v['read'],v['other']] for m,v in models.items()}] for p,models in files.items()}
payload['periods'] = {interval:[[[m,t,dict(v)] for (m,t),v in periods[(interval,side)].items()] for side in (0,1)] for interval in windows}
payload['cutoff'] = anchor.isoformat(timespec='seconds')
payload['clients'] = {client:dict(files=len(client_paths[client]),read=v['read'],other=v['total']-v['read'],
    models={m:[u['read'],u['total']-u['read']] for m,u in client_models[client].items()}) for client,v in sources.items()}
payload['excluded'] = sum(v['total'] for (model,_),v in totals.items() if model not in target)
payload['codex'] = {ext: sum(v for (suffix,model),v in codex_counts.items()
                             if suffix == ext)
                    for ext in ('.jsonl','.zst')}
payload['codexFiles'] = {ext:len(paths) for ext,paths in codex_files.items()}
payload['hourly'] = {hour:[[model,tier,dict(usage)] for (model,tier),usage in groups.items()]
                     for hour,groups in sorted(hourly.items())}
payload['undated'] = undated
payload['skipped'] = dict(skipped)
payload['probes'] = probes
payload['via'] = dict(via)
payload['detected'] = {name:any(p.exists() for p in paths) for name,paths in {
    'T3 Code':[h/'.t3'],
    'Kiro':[h/'.kiro',h/'Library/Application Support/Kiro']}.items()}
print(json.dumps(payload, ensure_ascii=False))
