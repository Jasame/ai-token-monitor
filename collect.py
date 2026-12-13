from pathlib import Path
import hashlib
import json,re,collections,sqlite3,subprocess,datetime,zoneinfo
h=Path.home(); tz=zoneinfo.ZoneInfo('Etc/GMT-8')
scope=[]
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
        moment = datetime.datetime.fromtimestamp(seconds, tz)
    elif isinstance(stamp, str) and len(stamp) > 10:
        try:
            moment = datetime.datetime.fromisoformat(stamp.replace('Z', '+00:00'))
        except ValueError:
            return None
        moment = moment.astimezone(tz) if moment.tzinfo else moment.replace(tzinfo=tz)
    else:
        return None
    return moment

def usage_hour(stamp):
    moment = moment_of(stamp)
    return moment.isoformat(timespec='hours') if moment else None

def add(source,model,inp,cache,wr5,wr60,out,tu=None,stamp=None, tier='', *, path):
    model = model or source+" · 未标明模型"
    model = {'kimi-k3.1-pro':'Kimi K3.1 Pro','minimax-m4':'MiniMax M4',
             'deepseek-v4.1-flash':'DeepSeek V4.1 Flash',
             'deepseek-v4.1-flash-1017-ultrafast':'DeepSeek V4.1 Flash 1017 Ultrafast'}.get(model,model)
    if model not in target:
        if not any((inp,cache,wr5,wr60,out,tu)):
            return
        target.add(model)
        scope.append({'model':model})
    k=(model,tier)
    if tu is None:tu=inp+cache+wr5+wr60+out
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
def walk(root,needle,suffix='*.jsonl'):
    for p in root.rglob(suffix):
        with p.open('rb') as f:
            for b in f:
                if not any(n in b for n in needle): continue
                try:yield p,json.loads(b)
                except (ValueError,UnicodeError):continue
def walk_codex(roots, needle):
    paths = [p for suffix in ("*.jsonl", "*.jsonl.zst") for root in roots
             for p in sorted(root.rglob(suffix))]
    for p in paths:
        digest = hashlib.sha256()
        files[p]
        if p.suffix == ".zst":
            with subprocess.Popen(["zstd", "-dc", "--", str(p)], stdout=subprocess.PIPE) as proc:
                for b in proc.stdout:
                    digest.update(b)
                    if not any(n in b for n in needle):
                        continue
                    yield p, json.loads(b)
                if proc.wait():
                    raise RuntimeError(f"Cannot decode {p}")
        else:
            with p.open("rb") as f:
                for b in f:
                    digest.update(b)
                    if not any(n in b for n in needle):
                        continue
                    try:
                        yield p, json.loads(b)
                    except ValueError:
                        if b.endswith(b"\n"):
                            raise
        digests[p] = digest.hexdigest()
claude_names={'claude-opus-5-5':'Claude Opus 5.5','claude-fable-5-2':'Claude Fable 5.2','claude-sonnet-5-5':'Claude Sonnet 5.5','claude-haiku-5-5':'Claude Haiku 5.5'}
claude={}
for p,d in walk(h/'.claude/projects',(b'"input_tokens"',b'"output_tokens"')):
    if d.get('type')!='assistant':continue
    m=d.get('message') or {}; u=m.get('usage'); model=m.get('model')
    if not isinstance(u,dict) or model in ('<synthetic>','synthetic'):continue
    key=(m.get('id'),d.get('requestId')) if m.get('id') and d.get('requestId') else m.get('id') or d.get('requestId') or d.get('uuid')
    if not key:continue
    v=tuple(u.get(k) or 0 for k in ('input_tokens','cache_read_input_tokens','cache_creation_input_tokens','output_tokens'))
    previous=claude.get(key)
    stamp=d.get('timestamp')
    if previous:
        stamp=min(filter(None, (previous[-1], stamp)), default=None)
        if sum(previous[0])>=sum(v):
            claude[key]=(*previous[:-1], stamp)
            continue
    claude[key]=v,model,u.get('cache_creation'),p,stamp
for (inp,read,write,out),model,details,p,stamp in claude.values():
    wr60=min(write,(details or {}).get('ephemeral_1h_input_tokens',0) or 0)
    tier='long' if model=='claude-haiku-5-5' and inp+read+write>100000 else ''
    add('Claude Code',claude_names.get(model,model),inp,read,write-wr60,wr60,out,stamp=stamp,tier=tier,path=p)
desktop_seen=set()
for folder in ('Claude-3p','Claude'):
    root=h/'Library/Application Support'/folder/'local-agent-mode-sessions'
    for p,d in walk(root,(b'"inputTokens"',),'*.ndjson'):
        if not d.get('models'):
            continue
        key=(p.name,d.get('ts'),json.dumps(d['models'],sort_keys=True))
        if key in desktop_seen:
            continue
        desktop_seen.add(key)
        for model,u in d['models'].items():
            inp,read,write,out=[u.get(k,0) or 0 for k in ('inputTokens','cacheReadTokens','cacheWriteTokens','outputTokens')]
            wr60=min(write,u.get('cacheWrite1hTokens',0) or 0)
            add('Claude Desktop 3p' if folder=='Claude-3p' else 'Claude Desktop',claude_names.get(model,model),inp,read,write-wr60,wr60,out,stamp=d.get('ts'),path=p)

codex_names={'gpt-6.2-sol':'GPT-6.2 Sol','gpt-6.2-astra':'GPT-6.2 Astra','codex-auto-review':'Codex Auto Review'}
fields=('input_tokens','cached_input_tokens','cache_write_input_tokens','output_tokens','total_tokens')
model=None; prev={}; seen=set()
codex_counts=collections.Counter()
codex_files=collections.defaultdict(set)
for p,d in walk_codex((h/'.codex/sessions',h/'.codex/archived_sessions'),(b'"turn_context"',b'"session_meta"',b'"token_count"')):
    if p not in prev:prev[p]=(0,)*len(fields);model=None
    u=d.get('payload') or {}
    if d.get('type') in ('turn_context','session_meta') and u.get('model'):model=u['model']
    if d.get('type')!='event_msg' or u.get('type')!='token_count':continue
    info=(u.get('info') or {}).get('total_token_usage')
    if not info:continue
    curr=tuple(info.get(k,0) for k in fields); before=prev[p];prev[p]=curr
    if before==curr or (d.get('timestamp'),curr) in seen:continue
    seen.add((d.get('timestamp'),curr))
    if curr[-1]<before[-1]: before=(0,)*len(fields)
    delta=tuple(c-a for c,a in zip(curr,before))
    model_name=codex_names.get(model,model)
    if model and re.fullmatch(r'gpt-[0-9.]+-(sol|astra|luna)',model):
        version,family=model[4:].split('-')
        model_name='GPT-'+version+' '+family.title()
    last=(u.get('info') or {}).get('last_token_usage') or {}
    last_delta=tuple(last.get(k,0) for k in fields)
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
        add('Codex',model_name,inp-rd-wr,rd,wr,0,out,total,stamp=stamp,tier=tier,path=p)
    total=delta[-1]
    codex_counts[(p.suffix,model_name)]+=total
    codex_files[p.suffix].add(p)


g=h/'.gemini/antigravity/conversations'
gem_names={'gemini-4-carbon':'Gemini 4 Carbon','gemini-4-hydrogen':'Gemini 4 Hydrogen','gemini-4-hydrogen-tiered-high':'Gemini 4 Hydrogen Tiered High','gemini-3.8-flash-control':'Gemini 3.8 Flash Control','gemini-3.8-flash':'Gemini 3.8 Flash','gemini-4-argon':'Gemini 4 Argon'}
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
    for p in g.glob('*.db'):
        for idx,b in readonly(p).execute('select idx,data from gen_metadata'):
            key=(p.stem,idx)
            if key in gem_seen:
                continue
            gem_seen.add(key)
    
            a=pb(b); m=pb(a.get(1,b'')); u=pb(m.get(4,b''))
            inp,rd,out=(u.get(i,0) for i in (2,5,3))
            if not inp+rd+out:continue
            model=m.get(19,b'').decode(errors='replace')
            hours=gem_hours[p.stem][(inp,rd,out)]
            add(client,gem_names.get(model,model),inp,rd,0,0,out,
                stamp=next(iter(hours)) if len(hours)==1 else None,path=p)
    
oc_names={'deepseek-v4.1-flash-free':'DeepSeek V4.1 Flash Free','mimo-v2.6-flash-free':'MiMo V2.6 Flash Free','Sage-S2.1-Flash':'Sage S2.1 Flash','Atria-Dawn':'Atria Dawn'}
oc_path=h/'.local/share/opencode/opencode.db'
if oc_path.is_file():
    db=readonly(oc_path)
    ses=collections.defaultdict(collections.Counter)
    tables={row[0] for row in db.execute("select name from sqlite_master where type='table'")}
    for sid,ts,data in db.execute("select session_id,time_created,data from session_message where type='assistant'") if 'session_message' in tables else ():
        d=json.loads(data); m=(d.get('model') or {}).get('id'); u=d.get('tokens') or {}; cache=u.get('cache') or {}
        inp=u.get('input',0) or 0; rd=cache.get('read',0) or 0; wr=cache.get('write',0) or 0; out=(u.get('output',0) or 0)+(u.get('reasoning',0) or 0)
        if inp+rd+wr+out:
            ses[sid].update(input=inp,read=rd,write=wr,output=out)
            add('OpenCode message',oc_names.get(m,m),inp,rd,wr,0,out,stamp=ts,path=oc_path)
            ses[sid].setdefault(('model',m),1)
    for sid,model,inp,rd,wr,out in db.execute('select id,model,tokens_input,tokens_cache_read,tokens_cache_write,tokens_output+tokens_reasoning from session_v2') if {'session_v2','session_message'} <= tables else ():
        logged=ses[sid]
        diff=tuple(v-logged[k] for k,v in zip(('input','read','write','output'),(inp,rd,wr,out)))
        if not any(diff):continue
        name=(json.loads(model) or {}).get('id') if model else None
        seen=[k[1] for k in logged if isinstance(k,tuple)]
        m=name if seen==[name] else None
        add('OpenCode session adjustment',oc_names.get(m,m),diff[0],diff[1],diff[2],0,diff[3],path=oc_path)
    
wb=h/'.workbuddy'; seen=set(); wb_project=collections.Counter()
for p,d in walk(wb/'projects',(b'"total_tokens"',)):
    u=(d.get('message') or {}).get('usage') or {}
    if 'total_tokens' not in u:continue
    key=(d.get('sessionId'),d.get('id'))
    if key in seen:continue
    seen.add(key)
    inp,rd,wr,out=[u.get(k,0) or 0 for k in ('input_tokens','cache_read_input_tokens','cache_creation_input_tokens','output_tokens')]
    model=(d.get('providerData') or {}).get('model')
    wb_project[(inp,out,u['total_tokens'])]+=1
    add('WorkBuddy project',model,inp-rd-wr,rd,wr,0,out,u['total_tokens'],stamp=d.get('timestamp'),path=p)
wb_seen=set()
for p in (wb/'logs').rglob('*.log'):
    if p.stat().st_size>150_000_000:continue
    for b in p.open('rb'):
        if b'"prompt_tokens"' not in b:continue
        def f(k):
            m=re.search(rb'"'+k+rb'"\s*:\s*"([^"]*)"',b)
            return m[1].decode(errors='ignore') if m else ''
        inp,out,total=(int(f(k) or 0) for k in (b'prompt_tokens',b'completion_tokens',b'total_tokens'))
        k=(inp,out,total); model=f(b'model')
        if not total or k in wb_project or model!='wb-lite':continue
        req=(f(b'conversation_request_id'),f(b'message_id'))
        if req in wb_seen:continue
        wb_seen.add(req)
        add('WorkBuddy title', 'WB Lite',inp,0,0,0,out,total,path=p)

dsh_names={'deepseek-v4.1-flash-1017':'DeepSeek V4.1 Flash 1017','kimi-k3.1-pro':'Kimi K3.1 Pro','moonshotai/kimi-k3.1-pro':'Kimi K3.1 Pro','qwen3.8-flash-next-iq2_xs':'Qwen 3.8 Flash Next IQ2 XS','z-ai/glm-5.3-flash':'GLM 5.3 Flash','minimaxai/minimax-m3.1-flash':'MiniMax M3.1 Flash','nvidia/nemotron-3.5-super-vl-120b-a12b':'Nemotron 3.5 Super VL','nvidia/nemotron-3.5-lightning-30b-a3b':'Nemotron 3.5 Lightning'}
aliases=claude_names|gem_names|codex_names|dsh_names
def harness_usage():
    root=h/'.dsh/sessions'
    for path in root.rglob('*.zstd'):
        seen_sequences=set()
        model=None
        with subprocess.Popen(['zstd','-dc','--',str(path)],stdout=subprocess.PIPE) as proc:
            for line in proc.stdout:
                if not line.strip():
                    continue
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
                if not usage or not usage.get('totalTokens') or seq in seen_sequences:
                    continue
                if seq is not None:
                    seen_sequences.add(seq)
                yield (path.relative_to(root),model,record.get('time'),
                       usage.get('inputTokens') or 0,usage.get('cacheReadTokens') or 0,
                       usage.get('cacheWriteTokens') or 0,usage.get('outputTokens') or 0,usage['totalTokens'])
            if proc.wait():
                raise RuntimeError('DeepSeek Harness 解压失败')

for filename,model,ts,inp,rd,wr,out,total in harness_usage():
    if not total:continue
    tier='long' if model=='claude-haiku-5-5' and inp+rd+wr>100000 else ''
    add('DeepSeek Harness',aliases.get(model,model),inp,rd,wr,0,out,total,stamp=ts,tier=tier,path=h/'.dsh/sessions'/filename)
qoder_seen=set()
for p,d in walk(h/'.qoder-cn/projects',(b'"input_tokens"',)):
    if d.get('type')!='assistant':
        continue
    message=d.get('message') or {}
    usage=message.get('usage') or {}
    key=message.get('id') or d.get('uuid')
    if not key or key in qoder_seen:
        continue
    inp,read,write,out=[usage.get(k) or 0 for k in ('input_tokens','cache_read_input_tokens','cache_creation_input_tokens','output_tokens')]
    if inp+read+write+out:
        qoder_seen.add(key)
        add('Qoder CN',message.get('model'),inp,read,write,0,out,stamp=d.get('timestamp'),path=p)
stamp=datetime.datetime.now(tz).isoformat(timespec='seconds')
payload={'stamp':stamp,'rows':[{**r,'components':{tier:dict(v) for (model,tier),v in totals.items() if model==r['model']}} for r in scope]}

payload['audit'] = {str(p.relative_to(h)): [digests.get(p), {m:[v['read'],v['other']] for m,v in models.items()}] for p,models in files.items()}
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
assert sum(u['total'] for group in hourly.values() for u in group.values())+undated == sum(
    v['total'] for (model,_),v in totals.items() if model in target)
print(json.dumps(payload, ensure_ascii=False))
