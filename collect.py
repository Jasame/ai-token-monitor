from pathlib import Path
import functools,json,re,collections,sqlite3,datetime,zoneinfo,os
from contextlib import closing
from names import display
from logs import Store,parser,BAD
h=Path.home()
def local_zone():
    """The zone of this Mac. Days and hours follow its clock."""
    for name in (os.environ.get('MONITOR_TZ'),os.path.realpath('/etc/localtime').partition('zoneinfo/')[2]):
        try:
            if name:return zoneinfo.ZoneInfo(name)
        except (ValueError,OSError,zoneinfo.ZoneInfoNotFoundError):pass
    return datetime.timezone(datetime.datetime.now().astimezone().utcoffset())
tz=local_zone()
store=Store()
scope=[]
skipped=store.skipped
probes=[]
via=collections.Counter()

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
@functools.lru_cache(maxsize=None)
def project_of(cwd):
    """The folder a session started in. Worktrees belong to their repository."""
    if not isinstance(cwd,str) or not cwd.startswith('/'):return None
    cwd=re.sub(r'/\.claude/worktrees/[^/]+.*','',cwd.rstrip('/') or '/')
    match=re.fullmatch(r'.*/\.codex/worktrees/[^/]+/([^/]+).*',cwd)
    if match:return '~/.codex/worktrees/'+match[1]
    home=str(h)
    # A subfolder of a repository counts as the repository, as long as it still exists.
    for folder in (cwd,*map(str,Path(cwd).parents)):
        if folder in (home,'/'):break
        if os.path.exists(folder+'/.git'):
            cwd=folder
            break
    return '~'+cwd[len(home):] if cwd==home or cwd.startswith(home+'/') else cwd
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
loose=collections.defaultdict(collections.Counter)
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
projects = set()
kept = collections.Counter()

@functools.lru_cache(maxsize=None)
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

@functools.lru_cache(maxsize=None)
def usage_hour(stamp):
    moment = moment_of(stamp)
    return moment.isoformat(timespec='hours') if moment else None

def add(source,model,inp,cache,wr5,wr60,out,tu=None,stamp=None, tier='', *, path, signed=False, project=None, live=True):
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
    u=dict(input=inp,read=cache,write5=wr5,write60=wr60,output=out,adjustment=tu-inp-cache-wr5-wr60-out,total=tu)
    if not live:kept.update(tokens=tu)
    client = source.split()[0] if source.startswith(('OpenCode ', 'WorkBuddy ')) else source
    client_paths[client].add(path)
    client_models[client][model].update(u)
    k=(model,tier,project,client)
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
            loose[k].update(u)
        else:
            hourly[hour[:13]][k].update(u)
            moment = moment_of(stamp)
            hour_only = stamp == hour
            for interval, bounds in windows.items():
                for side, (start, end) in enumerate(bounds):
                    if start <= moment <= end:
                        if hour_only and moment.replace(minute=0) == end.replace(minute=0,second=0,microsecond=0):
                            continue
                        periods[(interval,side)][(model,tier,hour[:10])].update(u)
def readonly(p):
    return sqlite3.connect(p.as_uri()+'?mode=ro'+('' if p.with_name(p.name+'-shm').is_file() else '&immutable=1'),uri=True)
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
@parser()
def claude_line(d,state):
    if 'cwd' not in state and isinstance(d.get('cwd'),str):state['cwd']=d['cwd']
    if d.get('type')!='assistant':return None
    m=d.get('message') or {}; u=m.get('usage'); model=m.get('model')
    if not isinstance(u,dict) or model in ('<synthetic>','synthetic'):return None
    key=[m.get('id'),d.get('requestId')] if m.get('id') and d.get('requestId') else m.get('id') or d.get('requestId') or d.get('uuid')
    if not key:return None
    v=[num(u.get(k)) for k in ('input_tokens','cache_read_input_tokens','cache_creation_input_tokens','output_tokens')]
    made=u.get('cache_creation')
    return [key,v,model,num(made.get('ephemeral_1h_input_tokens')) if isinstance(made,dict) else 0,
            d.get('timestamp') if isinstance(d.get('timestamp'),str) else None,d.get('entrypoint')]
def claude_fold(events,into=None,extra=()):
    """A streamed message is logged several times. Keep the largest count and the earliest time."""
    best={} if into is None else into
    for event in events:
        key,v,model,long_write,stamp,entry=event[:6]
        name=tuple(key) if isinstance(key,list) else key
        old=best.get(name)
        if old:
            stamp=min(filter(None,(old[4],stamp)),default=None)
            if sum(old[1])>=sum(v):
                old[4]=stamp
                continue
        best[name]=[key,v,model,long_write,stamp,entry,*extra]
    return list(best.values()) if into is None else best
def entries(kind,pairs,*args,**options):
    """Existing files first, then files that are gone. The first copy of a record is the one that counts."""
    seen_paths=[]
    for client,p in pairs:
        seen_paths.append(p)
        entry=store.file(kind,client,p,*args,**options)
        if entry:yield entry
    for entry in store.gone(kind,seen_paths):
        kept.update(files=1)
        yield entry
claude={}
for e in entries('claude',[(client,p) for client,root in claude_roots for p in tree(root,'.jsonl')],
                 (b'"input_tokens"',b'"output_tokens"'),claude_line,claude_fold):
    claude_fold(e.events,claude,(e.path,e.client,project_of(e.project) if e.client=='Claude Code' else None,e.live))
logged=collections.defaultdict(list)
for _,(inp,read,write,out),model,wr60,stamp,entry,p,client,project,live in claude.values():
    wr60=min(write,wr60)
    add(client,model,inp,read,write-wr60,wr60,out,stamp=stamp,tier=haiku_tier(model,inp+read+write),path=p,project=project,live=live)
    if entry=='t3-code':via['Claude Code']+=inp+read+write+out
    logged[(display(model),inp,read,write,out)].append(moment_of(stamp))
desktop_seen=set()
@parser()
def ledger_line(d,state):
    return [d.get('ts'),d['models']] if isinstance(d.get('models'),dict) and d['models'] else None
for e in entries('ledger',[('Claude Desktop 3p' if root.parent.name=='Claude-3p' else 'Claude Desktop',p) for root in desktop for p in tree(root,'.ndjson')],
                 (b'"inputTokens"',),ledger_line):
    for ts,models in e.events:
        key=(e.path.name,str(ts),json.dumps(models,sort_keys=True))
        if key in desktop_seen:
            continue
        desktop_seen.add(key)
        for model,u in models.items():
            if not isinstance(u,dict):
                skipped['records']+=1
                continue
            inp,read,write,out=[num(u.get(k)) for k in ('inputTokens','cacheReadTokens','cacheWriteTokens','outputTokens')]
            # The ledger and a transcript can describe the same request. Count it once.
            same=logged.get((display(model),inp,read,write,out),[])
            moment=moment_of(ts) if isinstance(ts,(str,int,float)) else None
            twin=next((i for i,t in enumerate(same) if t and moment and abs((t-moment).total_seconds())<=30),None)
            if twin is not None:
                same.pop(twin)
                continue
            wr60=min(write,num(u.get('cacheWrite1hTokens')))
            add(e.client,model,inp,read,write-wr60,wr60,out,
                stamp=ts if moment else None,tier=haiku_tier(model,inp+read+write),path=e.path,live=e.live)
for client,root in claude_roots:
    if client=='Claude Code':probes.append([client,short(root),sum(1 for _ in tree(root,'.jsonl'))])
if not any(c=='Claude Code' for c,_ in claude_roots):probes.append(['Claude Code','.claude/projects',None])
for root in desktop:
    nested=[r for _,r in claude_roots if root in r.parents]
    probes.append(['Claude Desktop',short(root),sum(1 for r in nested for _ in tree(r,'.jsonl'))+sum(1 for _ in tree(root,'.ndjson')) if root.is_dir() else None])

fields=('input_tokens','cached_input_tokens','cache_write_input_tokens','output_tokens','total_tokens')
seen=set()
codex_homes=[*env_paths('CODEX_HOME'),h/'.codex',*sorted(h.glob('.codex[-_.]*')),*t3_homes()]
codex_roots=distinct(home/folder for home in codex_homes for folder in ('sessions','archived_sessions'))
codex_counts=collections.Counter()
codex_files=collections.defaultdict(set)
@parser()
def codex_line(d,state):
    u=d.get('payload') or {}
    if d.get('type') in ('turn_context','session_meta'):
        if u.get('model'):state['model']=u['model']
        if 'cwd' not in state and isinstance(u.get('cwd'),str):state['cwd']=u['cwd']
    if d.get('type')=='session_meta':state['t3']=str(u.get('originator') or '').lower().startswith(('t3code','t3-code','t3 code'))
    if d.get('type')!='event_msg' or u.get('type')!='token_count':return None
    info=(u.get('info') or {}).get('total_token_usage')
    if not info:return None
    curr=[num(info.get(k)) for k in fields]
    last=(u.get('info') or {}).get('last_token_usage') or {}
    if state.get('last')==curr:return None
    event=[d.get('timestamp'),curr,[num(last.get(k)) for k in fields],state.get('model'),1 if state.get('t3') else 0]
    state['last']=curr
    return event
codex_paths=[('Codex',p) for suffix in ('.jsonl','.jsonl.zst') for root in codex_roots for p in tree(root,suffix)]
def codex_events():
    for e in entries('codex',codex_paths,(b'"turn_context"',b'"session_meta"',b'"token_count"'),codex_line,digest=True):
        if e.live:files[e.path]
        digests[e.path]=e.digest
        before=(0,)*len(fields)
        for when,curr,last_delta,model,from_t3 in e.events:
            curr,last_delta=tuple(curr),tuple(last_delta)
            identity=(str(when),curr)
            start,before=before,curr
            if start==curr or identity in seen:continue
            seen.add(identity)
            yield e,when if isinstance(when,(str,int,float)) else None,start,curr,last_delta,model,from_t3
for e,when,before,curr,last_delta,model,from_t3 in codex_events():
    p=e.path
    if curr[-1]<before[-1]: before=(0,)*len(fields)
    delta=tuple(c-a for c,a in zip(curr,before))
    portions=[(delta,when)]
    if before == (0,)*len(fields):
        if last_delta != delta:
            if last_delta[-1]>0 and all(a>=b>=0 for a,b in zip(delta,last_delta)):
                portions=[(last_delta,when),
                          (tuple(a-b for a,b in zip(delta,last_delta)),None)]
            else:
                portions=[(delta,None)]
    for (inp,rd,wr,out,total), stamp in portions:
        single_request = stamp and (inp,rd,wr,out,total) == last_delta
        tier = 'long' if single_request and inp > 272000 else ''
        add('Codex',model,inp-rd-wr,rd,wr,0,out,total,stamp=stamp,tier=tier,path=p,project=project_of(e.project),live=e.live)
    total=delta[-1]
    if from_t3:via['Codex']+=total
    codex_counts[(p.suffix,model)]+=total
    codex_files[p.suffix].add(p)
for root in codex_roots:probes.append(['Codex',short(root),sum(1 for _ in tree(root,'.jsonl','.jsonl.zst'))])


def rows_of(p,query,skipped):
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
@parser()
def brain_line(d,state):
    if d.get('source')!='MODEL' or 'input_tokens' not in d:return None
    return [[d.get(k,0) for k in ('input_tokens','cache_read_tokens','output_tokens')],d.get('created_at')]
def gem_rows(p,skipped):
    found=[]
    for idx,b in rows_of(p,'select idx,data from gen_metadata',skipped):
        try:
            a=pb(b); m=pb(a.get(1,b'')); u=pb(m.get(4,b''))
            inp,rd,out=(u.get(i,0) for i in (2,5,3))
            if inp+rd+out:found.append([idx,inp,rd,out,m.get(19,b'').decode(errors='replace')])
        except BAD:skipped['records']+=1
    return found
def tables(kind,client,paths,load):
    for p in paths:
        e=store.table(kind,client,p,load)
        if e:yield e
    for e in store.gone(kind,paths):
        kept.update(files=1)
        yield e
gem_seen=set()
for flavor,client in [('antigravity','Antigravity'),('antigravity-ide','Antigravity IDE'),('antigravity-cli','Antigravity CLI')]:
    g=h/'.gemini'/flavor/'conversations'; brain=g.parent/'brain'
    gem_hours=collections.defaultdict(lambda: collections.defaultdict(set))
    for e in entries('brain-'+flavor,[(client,p) for p in tree(brain,'transcript.jsonl')],(b'"input_tokens"',),brain_line):
        for signature,created in e.events:
            moment=usage_hour(created) if isinstance(created,(str,int,float)) else None
            if moment:gem_hours[e.path.relative_to(brain).parts[0]][tuple(signature)].add(moment)
    for e in tables('gem-'+flavor,client,sorted(g.glob('*.db')),gem_rows):
        for idx,inp,rd,out,model in e.events:
            key=(e.path.stem,idx)
            if key in gem_seen:continue
            gem_seen.add(key)
            hours=gem_hours[e.path.stem][(inp,rd,out)]
            add(client,model,inp,rd,0,0,out,
                stamp=next(iter(hours)) if len(hours)==1 else None,path=e.path,live=e.live)

def opencode_rows(p,skipped):
    found=[]
    ses=collections.defaultdict(collections.Counter)
    names={row[0] for row in rows_of(p,"select name from sqlite_master where type='table'",skipped)}
    for sid,ts,data in rows_of(p,"select session_id,time_created,data from session_message where type='assistant'",skipped) if 'session_message' in names else ():
        try:
            d=json.loads(data); m=(d.get('model') or {}).get('id'); u=d.get('tokens') or {}; cache=u.get('cache') or {}
            inp,rd,wr=num(u.get('input')),num(cache.get('read')),num(cache.get('write')); out=num(u.get('output'))+num(u.get('reasoning'))
        except BAD:
            skipped['records']+=1
            continue
        if inp+rd+wr+out:
            ses[sid].update(input=inp,read=rd,write=wr,output=out)
            found.append(['message',m,inp,rd,wr,out,ts])
            ses[sid].setdefault(('model',m),1)
    for sid,model,inp,rd,wr,out in rows_of(p,'select id,model,tokens_input,tokens_cache_read,tokens_cache_write,tokens_output+tokens_reasoning from session_v2',skipped) if {'session_v2','session_message'} <= names else ():
        seen_session=ses[sid]
        diff=tuple(num(v)-seen_session[k] for k,v in zip(('input','read','write','output'),(inp,rd,wr,out)))
        if not any(diff):continue
        try:name=(json.loads(model) or {}).get('id') if model else None
        except BAD:name=None
        used=[k[1] for k in seen_session if isinstance(k,tuple)]
        found.append(['session adjustment',name if used==[name] else None,*diff,None])
    return found
oc_path=h/'.local/share/opencode/opencode.db'
for e in tables('opencode','OpenCode',[oc_path] if oc_path.is_file() else [],opencode_rows):
    for what,m,inp,rd,wr,out,ts in e.events:
        add('OpenCode '+what,m,inp,rd,wr,0,out,stamp=ts if isinstance(ts,(str,int,float)) else None,path=e.path,signed=what!='message',live=e.live)

wb=h/'.workbuddy'; wb_keys=set(); wb_project=collections.Counter()
@parser()
def workbuddy_line(d,state):
    u=(d.get('message') or {}).get('usage') or {}
    if 'total_tokens' not in u:return None
    return [str(d.get('sessionId')),str(d.get('id')),*[num(u.get(k)) for k in ('input_tokens','cache_read_input_tokens','cache_creation_input_tokens','output_tokens','total_tokens')],
            (d.get('providerData') or {}).get('model'),d.get('timestamp') if isinstance(d.get('timestamp'),(str,int,float)) else None]
for e in entries('workbuddy',[('WorkBuddy',p) for p in tree(wb/'projects','.jsonl')],(b'"total_tokens"',),workbuddy_line):
    for session,ident,inp,rd,wr,out,total,model,when in e.events:
        if (session,ident) in wb_keys:continue
        wb_keys.add((session,ident))
        wb_project[(inp,out,total)]+=1
        if total:add('WorkBuddy project',model,inp-rd-wr,rd,wr,0,out,total,stamp=when,path=e.path,live=e.live)
@parser(False)
def workbuddy_log(b,state):
    def f(k):
        m=re.search(rb'"'+k+rb'"\s*:\s*"([^"]*)"',b)
        return m[1].decode(errors='ignore') if m else ''
    inp,out,total=(int(f(k) or 0) for k in (b'prompt_tokens',b'completion_tokens',b'total_tokens'))
    if not total or f(b'model')!='wb-lite':return None
    return [inp,out,total,f(b'conversation_request_id'),f(b'message_id')]
def small(p):
    try:return p.stat().st_size<=150_000_000
    except OSError:return False
wb_seen=set()
for e in entries('workbuddy-log',[('WorkBuddy',p) for p in tree(wb/'logs','.log') if small(p)],(b'"prompt_tokens"',),workbuddy_log):
    for inp,out,total,*req in e.events:
        if (inp,out,total) in wb_project or tuple(req) in wb_seen:continue
        wb_seen.add(tuple(req))
        add('WorkBuddy title', 'WB Lite',inp,0,0,0,out,total,path=e.path,live=e.live)

@parser()
def harness_line(record,state):
    data=record.get('data') or {}
    kind=record.get('type')
    if kind=='request/context':state['model']=data.get('model')
    if kind=='assistant/message':usage=data.get('usage')
    elif kind=='assistant/attempt':
        usage=next((item['chunk']['usage'] for item in data.get('stream') or []
                    if ((item.get('chunk') or {}).get('usage') or {}).get('totalTokens') is not None),None)
    else:return None
    if not usage or not num(usage.get('totalTokens')):return None
    when=record.get('time')
    return [record.get('seq'),state.get('model'),*[num(usage.get(k)) for k in ('inputTokens','cacheReadTokens','cacheWriteTokens','outputTokens','totalTokens')],
            when if isinstance(when,(str,int,float)) else None]
harness_seen=set()
for e in entries('harness',[('DeepSeek Harness',p) for p in tree(h/'.dsh/sessions','.zstd')],(b'request/context',b'assistant/'),harness_line,replace=True):
    if not e.live and any(name==e.path.name for name,_ in harness_seen):continue
    harness_seen.add((e.path.name,None))
    sequences=set()
    for seq,model,inp,rd,wr,out,total,when in e.events:
        if seq is not None and str(seq) in sequences:continue
        sequences.add(str(seq))
        add('DeepSeek Harness',model,inp,rd,wr,0,out,total,stamp=when,tier=haiku_tier(model,inp+rd+wr),path=e.path,live=e.live)
@parser()
def qoder_line(d,state):
    if 'cwd' not in state and isinstance(d.get('cwd'),str):state['cwd']=d['cwd']
    if d.get('type')!='assistant':return None
    message=d.get('message') if isinstance(d.get('message'),dict) else {}
    usage=message.get('usage') if isinstance(message.get('usage'),dict) else {}
    key=message.get('id') or d.get('uuid')
    counts=[num(usage.get(k)) for k in ('input_tokens','cache_read_input_tokens','cache_creation_input_tokens','output_tokens')]
    return [str(key),message.get('model'),*counts,d.get('timestamp') if isinstance(d.get('timestamp'),(str,int,float)) else None] if key and any(counts) else None
qoder_seen=set()
for e in entries('qoder',[('Qoder CN',p) for p in tree(h/'.qoder-cn/projects','.jsonl')],(b'"input_tokens"',),qoder_line):
    for key,model,inp,read,write,out,when in e.events:
        if key in qoder_seen:continue
        qoder_seen.add(key)
        add('Qoder CN',model,inp,read,write,0,out,stamp=when,path=e.path,project=project_of(e.project),live=e.live)
store.commit()
stamp=datetime.datetime.now(tz).isoformat(timespec='seconds')
offset=datetime.datetime.now(tz).utcoffset()
minutes=int(offset.total_seconds()//60)
zone='UTC%s%d'%('-' if minutes<0 else '+',abs(minutes)//60)+(':%02d'%(abs(minutes)%60) if minutes%60 else '')
payload={'stamp':stamp,'zone':zone,'rows':scope,'loose':[[*k,dict(v)] for k,v in loose.items()]}

payload['audit'] = {short(p): [digests.get(p), {m:[v['read'],v['other']] for m,v in models.items()}] for p,models in files.items()}
payload['periods'] = {interval:[[[m,t,d,dict(v)] for (m,t,d),v in periods[(interval,side)].items()] for side in (0,1)] for interval in windows}
payload['cutoff'] = anchor.isoformat(timespec='seconds')
payload['clients'] = {client:dict(files=len(client_paths[client]),read=v['read'],other=v['total']-v['read'],
    models={m:[u['read'],u['total']-u['read']] for m,u in client_models[client].items()}) for client,v in sources.items()}
payload['codex'] = {ext: sum(v for (suffix,model),v in codex_counts.items()
                             if suffix == ext)
                    for ext in ('.jsonl','.zst')}
payload['codexFiles'] = {ext:len(paths) for ext,paths in codex_files.items()}
payload['hourly'] = {hour:[[*k,dict(usage)] for k,usage in groups.items()]
                     for hour,groups in sorted(hourly.items())}
payload['undated'] = undated
payload['skipped'] = dict(skipped)
payload['probes'] = probes
payload['via'] = dict(via)
payload['kept'] = dict(kept)
payload['detected'] = {name:any(p.exists() for p in paths) for name,paths in {
    'T3 Code':[h/'.t3'],
    'Kiro':[h/'.kiro',h/'Library/Application Support/Kiro']}.items()}
print(json.dumps(payload, ensure_ascii=False))
