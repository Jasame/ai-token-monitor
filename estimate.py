from pathlib import Path
from collections import Counter
from decimal import Decimal
import json, sys
from system import utf8

utf8()
source=json.load(sys.stdin)
fx=Decimal('6.68')
VERSION='1.4.0'
def rates(inp,read,output,write5=None,write60=None):
    inp,read,output=map(lambda n:Decimal(str(n)),(inp,read,output))
    return dict(input=inp,read=read,output=output,write5=Decimal(str(write5)) if write5 is not None else inp,
                write60=Decimal(str(write60)) if write60 is not None else inp)
# Official pages checked on this date. Rates without an official page keep the older reference label.
CHECKED='2026-12-16'
OFFICIAL_GEMINI=('Gemini 4 Carbon','Gemini 4 Neon','Gemini 4 Hydrogen','Gemini 3.8 Flash')
price={
    'Claude Opus 5':rates(5,.5,25,6.25,10),
    'Claude Fable 5.1':rates(10,.25,50,12.5,20),
    'Claude Fable 5':rates(10,1,50,12.5,20),
    'Claude Sonnet 5':rates(2,.2,10,2.5,4),
    'Gemini 4 Neon':rates(3,.15,15),
    'DeepSeek Flash':rates(.15,.003,.60),
    'DeepSeek V4.1 Flash 1214':rates(.15,.003,.60),
    'DeepSeek V4 Pro':rates(.66,.022,1.98),
    'Claude Opus 5.5':rates(4,.2,20,5,8),
    'Claude Fable 5.2':rates(8,.2,40,10,16),
    'Claude Sonnet 5.5':rates(2,.1,10,2.5,4),
    'Claude Haiku 5.5':rates(.1,.01,.5,.125,.20),
    'GPT-6.3 Astra':rates(8,.4,40,10,20),
    'GPT-6.1 Sol':rates(2,.1,10,2.5,5),
    'GPT-6 Astra':rates(10,1,50,12.5,25),
    'GPT-6.1 Terra':rates(1,.05,5,1.25,2.5),
    'GPT-6 Luna':rates(.1,.01,.5,.125,.25),
    'GPT-6 Sol':rates(2,.2,10,2.5,5),
    'DeepSeek V4.1 Flash':rates(.15,.003,.60),
    'DeepSeek V4.1 Flash 1017 Ultrafast':rates(.15,.003,.60),
    'GPT-6.2 Sol':rates(2,.1,10,2.5,5),
    'GPT-6.2 Astra':rates(8,.4,40,10,20),
    'Gemini 4 Carbon':rates(4,.2,20),
    'Gemini 4 Argon':rates(4,.2,20),
    'Gemini 4 Hydrogen':rates(1.5,.075,7.5),
    'Gemini 4 Hydrogen Tiered High':rates(1.5,.075,7.5),
    'Gemini 3.8 Flash':rates(.75,.075,3.75),
    'Gemini 3.8 Flash Control':rates(.75,.075,3.75),
    'DeepSeek V4.1 Flash 1017':rates(.15,.003,.60),
    'DeepSeek V4.1 Flash Free':rates(.15,.003,.60),
    'Kimi K3.1 Pro':rates(2,.2,10),
    'MiniMax M4':rates(.8,.05,3.1),
    'MiniMax M3.1 Flash':rates(.15,.015,.60),
    'GLM 5.3 Flash':rates(.15,.03,.50),
    'MiMo V2.6 Flash Free':rates(.14,.0028,.28),
    'Nemotron 3.5 Super VL':rates(0,0,0),
    'Nemotron 3.5 Lightning':rates(0,0,0),
}
for model in ('hy4-flash-free','hy4flash-free'):
    price[model]={k:v/fx for k,v in rates(.5,.02,2).items()}
refs={
    'MiniMax M4':'渠道参考',
    'Gemini 4 Hydrogen Tiered High':'同系列', 'Gemini 3.8 Flash Control':'同系列',
    'DeepSeek V4.1 Flash 1017':'峰谷价','DeepSeek V4.1 Flash Free':'峰谷价',
    'MiMo V2.6 Flash Free':'付费参考',
    'hy4-flash-free':'付费参考','hy4flash-free':'付费参考',
    'Nemotron 3.5 Super VL':'免费端点','Nemotron 3.5 Lightning':'免费端点',
}
peak_models = {m for m in price if m.startswith('DeepSeek ')}
refs.update({m:'峰谷价' for m in peak_models})
long_rates={'Claude Haiku 5.5':rates(.5,.05,2.5,.625,1)}
for name in ('GPT-6.3 Astra','GPT-6.2 Astra','GPT-6.2 Sol','GPT-6.1 Sol','GPT-6 Astra'):
    long_rates[name]={key:value*(Decimal('1.5') if key=='output' else 2) for key,value in price[name].items()}

# Announced price changes: model -> [(first day, rates)]. Usage before that day keeps the older price.
# Records without a time use the price in the table above.
changes={
    'Gemini 3.8 Flash':[('2027-01-01',rates(1.5,.15,7.5))],
    'Gemini 3.8 Flash Control':[('2027-01-01',rates(1.5,.15,7.5))],
}
def rate_at(model,tier,day=None):
    if tier=='long' and model in long_rates:return long_rates[model]
    rate=price[model]
    for start,later in changes.get(model,()):
        if day and day>=start:rate=later
    return rate

def rate_row(name,rate,label):
    url=None
    if name.startswith('GPT-') and rate:
        url='https://developers.openai.com/api/docs/models/'+name.lower().replace(' ','-')
    elif name.startswith('Claude ') and rate:
        url='https://platform.claude.com/docs/en/about-claude/pricing'
    elif name in OFFICIAL_GEMINI:
        url='https://ai.google.dev/gemini-api/docs/pricing'
    elif name=='MiniMax M4':
        url='https://openrouter.ai/minimax/minimax-m4'
    elif name in peak_models:
        url='https://api-docs.deepseek.com/quick_start/pricing/'
        if name.endswith(('Free','Ultrafast')):
            label='系列参考 · 峰谷'
    values={k:float(v) for k,v in rate.items() if not k.startswith('write') or name.startswith(('GPT-','Claude '))} if rate else None
    return dict(model=name,values=values,basis=label,peak=name in peak_models,url=url,
                checked=CHECKED if url and name!='MiniMax M4' else None)

def estimate_components(model,tier,usage,day=None):
    rate=rate_at(model,tier,day)
    cache=rate['read']*usage['read']/1000000
    other=sum(rate[k]*usage[k] for k in ('input','output','write5','write60'))/1000000
    return cache,other

# One pass over every hour, model, project and client. All totals below come from these numbers.
use={row['model']:Counter() for row in source['rows']}
cost={row['model']:[Decimal(0),Decimal(0)] for row in source['rows']}
cells={}; hours=sorted(source['hourly'])
def index(names):
    found={}
    return found,lambda name:found.setdefault(name,len(found))
models,model_index=index('model'); projects,project_index=index('project'); clients,client_index=index('client')
for at,groups in [*((i,source['hourly'][hour]) for i,hour in enumerate(hours)),(-1,source['loose'])]:
    day=hours[at][:10] if at>=0 else None
    for model,tier,project,client,usage in groups:
        use[model].update(usage)
        read_usd=other_usd=Decimal(0); unpriced=usage['total']
        if model in price:
            read_usd,other_usd=estimate_components(model,tier,usage,day)
            unpriced=usage['adjustment']
            cost[model][0]+=read_usd; cost[model][1]+=other_usd
        cell=cells.setdefault((at,model_index(model),project_index(project or ''),client_index(client)),[0,0,Decimal(0),Decimal(0),0])
        for i,value in enumerate((usage['read'],usage['total']-usage['read'],read_usd,other_usd,unpriced)):cell[i]+=value

rows=[]
for row in source['rows']:
    model=row['model']; u=use[model]
    peak=2 if refs.get(model)=='峰谷价' else 1
    # Tokens logged only as a total count as usage and are never priced.
    shown={'model':model,'read':u['read'],'other':u['total']-u['read'],'total':u['total'],'low':None,'high':None,
           'basis':refs.get(model,'标准价'),'hasData':bool(u),'undetailed':u['adjustment']}
    detailed=u['total']-u['adjustment']
    if u and model in price and (detailed or not u['adjustment']):
        cache,other=cost[model]
        shown.update(low=float(cache+other),high=float((cache+other)*peak),readLow=float(cache),readHigh=float(cache*peak),
                     otherLow=float(other),otherHigh=float(other*peak))
    else:
        shown['basis']='暂无记录' if not u else '无明细 · 未定价' if u['adjustment'] and not detailed else '未定价'
    rows.append(shown)
total=sum(r['total'] for r in rows)
priced=[r for r in rows if r['low'] is not None]
add=lambda key:sum(r[key] for r in priced)
report=dict(version=VERSION,stamp=source['stamp'],cutoff=source['cutoff'],zone=source['zone'],rows=rows,
    read=sum(r['read'] for r in rows),other=sum(r['other'] for r in rows),total=total,
    low=add('low'),high=add('high'),readCost=add('readLow'),otherCost=add('otherLow'),readHigh=add('readHigh'),otherHigh=add('otherHigh'),
    covered=len(priced),coverage=sum(r['total']-r['undetailed'] for r in priced)/total if total else None,
    undetailed=sum(r['undetailed'] for r in rows),undated=source['undated'],checked=CHECKED)

report['rates']=[]
for name in sorted(set(price) | {r['model'] for r in rows},key=lambda m:(m not in price,m)):
    label=refs.get(name,'标准价' if name.startswith(('GPT-','Claude ')) or name in OFFICIAL_GEMINI else '原参考价')
    report['rates'].append(rate_row(name,price.get(name),label if name in price else '未定价'))
    if name in long_rates:
        item=rate_row(name,long_rates[name],'长上下文')
        item['over']='100K' if name.startswith('Claude') else '272K'
        report['rates'].append(item)
    for start,later in changes.get(name,()):
        report['rates'].append({**rate_row(name,later,label),'since':start})
report.update({key:source[key] for key in ('codex','codexFiles','clients','skipped','probes','via','detected','kept','audit')})

plain=lambda cell:[cell[0],cell[1],round(float(cell[2]),6),round(float(cell[3]),6),cell[4]]
report['cube']=dict(hours=hours,models=list(models),projects=list(projects),clients=list(clients),
    facts=[[*key,*plain(cell)] for key,cell in cells.items()])
series={}
for (at,*_),cell in cells.items():
    if at<0:continue
    point=series.setdefault(hours[at],[0,0,Decimal(0),Decimal(0),0])
    for i,value in enumerate(cell):point[i]+=value
report['series']={hour:plain(point) for hour,point in series.items()}
report['periods']={}
for interval,sides in source['periods'].items():
    report['periods'][interval]=[]
    for side in sides:
        found={}
        for model,tier,day,usage in side:
            point=found.setdefault(model,[0,0,Decimal(0),Decimal(0),0])
            spent=estimate_components(model,tier,usage,day) if model in price else (0,0)
            for i,value in enumerate((usage['read'],usage['total']-usage['read'],*spent,usage['adjustment'] if model in price else usage['total'])):point[i]+=value
        report['periods'][interval].append({m:plain(p) for m,p in found.items()})
print(json.dumps(report,ensure_ascii=False))
