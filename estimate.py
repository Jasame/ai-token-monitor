from pathlib import Path
from collections import Counter
from decimal import Decimal
import json, sys

source=json.load(sys.stdin)
fx=Decimal('6.68')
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

def estimate_components(model,tier,usage):
    rate=long_rates.get(model,price[model]) if tier=='long' else price[model]
    cache=rate['read']*usage['read']/1000000
    other=sum(rate[k]*usage[k] for k in ('input','output','write5','write60'))/1000000
    return cache,other

rows=[]
read_cost=Decimal(0);other_cost=Decimal(0); read_high=Decimal(0);other_high=Decimal(0);high_cost=Decimal(0)
for row in source['rows']:
    model=row['model']
    has_data = bool(row['components'])
    use=Counter()
    for u in row['components'].values():
        use.update(u)
    displayed={'model': model,'read':use['read'],'other':use['total']-use['read'],'total':use['total'],'low':None,'high':None,'basis':refs.get(model,'标准价'),'hasData':has_data,
               # Tokens logged only as a total. They count as usage and are never priced.
               'undetailed':use['adjustment']}
    detailed=use['total']-use['adjustment']
    if has_data and model in price and (detailed or not use['adjustment']):
        cache=Decimal(0); other=Decimal(0)
        for tier,u in row['components'].items():
            reading,remaining=estimate_components(model,tier,u)
            cache+=reading
            other+=remaining
        low=cache+other
        high=2*low if displayed['basis']=='峰谷价' else low
        displayed.update(low=float(low),high=float(high))
        read_cost+=cache;other_cost+=other;high_cost+=high
        multiplier=2 if displayed['basis']=='峰谷价' else 1
        displayed.update(readLow=float(cache),readHigh=float(cache*multiplier),
                         otherLow=float(other),otherHigh=float(other*multiplier))
        read_high+=cache*multiplier;other_high+=other*multiplier
    else: displayed['basis']='暂无记录' if not has_data else '无明细 · 未定价' if use['adjustment'] and not detailed else '未定价'
    rows.append(displayed)
total=sum(r['total'] for r in rows)
coverage=sum(r['total']-r['undetailed'] for r in rows if r['low'] is not None)/total if total else None
report=dict(stamp=source['stamp'],rows=rows,read=sum(r['read'] for r in rows),other=sum(r['other'] for r in rows),
    total=sum(r['total'] for r in rows),low=float(read_cost+other_cost),high=float(high_cost),readCost=float(read_cost),otherCost=float(other_cost),
    readHigh=float(read_high),otherHigh=float(other_high),covered=sum(r['low'] is not None for r in rows),coverage=coverage,
    undetailed=sum(r['undetailed'] for r in rows),version='1.2.0')

report['rates']=[]
for name in sorted(set(price) | {r['model'] for r in rows},key=lambda m:(m not in price,m)):
    label=refs.get(name,'标准价' if name.startswith(('GPT-','Claude ')) or name in OFFICIAL_GEMINI else '原参考价')
    report['rates'].append(rate_row(name,price.get(name),label if name in price else '未定价'))
    if name in long_rates:
        threshold='100K' if name.startswith('Claude') else '272K'
        item=rate_row(name,long_rates[name],'长上下文')
        item['model']+=' · 输入 > '+threshold
        report['rates'].append(item)
report.update({key: source[key] for key in ('excluded','codex','codexFiles','clients','skipped','probes','via','detected')})
def add_point(point, read, other, read_usd, other_usd, unpriced):
    point[0] += read
    point[1] += other
    point[2] += read_usd
    point[3] += other_usd
    point[4] += unpriced

def blank_point():
    return [0, 0, Decimal(0), Decimal(0), 0]

def encode_point(point):
    read, other, read_usd, other_usd, unpriced = point
    return [read, other, float(read_usd), float(other_usd), unpriced]

report['series'] = {}
report['modelSeries'] = {row['model']: {} for row in rows}
dated_by_model = Counter()
for hour, groups in source['hourly'].items():
    all_models = blank_point()
    for model, tier, usage in groups:
        read = usage['read']
        other = usage['total'] - read
        read_usd, other_usd, unpriced = Decimal(0), Decimal(0), 0
        if model in price:
            read_usd, other_usd = estimate_components(model, tier, usage)
            unpriced = usage['adjustment']
        else:
            unpriced = usage['total']
        model_point = report['modelSeries'][model].setdefault(hour, blank_point())
        add_point(model_point, read, other, read_usd, other_usd, unpriced)
        add_point(all_models, read, other, read_usd, other_usd, unpriced)
        dated_by_model[model] += usage['total']
    report['series'][hour] = encode_point(all_models)
report['modelSeries'] = {
    model: {hour: encode_point(point) for hour, point in hours.items()}
    for model, hours in report['modelSeries'].items()
}
report['modelUndated'] = {row['model']: row['total'] - dated_by_model[row['model']] for row in rows}
report['undated'] = source['undated']
report['cutoff'] = source['cutoff']
report['periods'] = {}
for interval, sides in source['periods'].items():
    report['periods'][interval] = []
    for side in sides:
        models = {}
        for model, tier, usage in side:
            point = models.setdefault(model, blank_point())
            read = usage['read']
            cost = estimate_components(model,tier,usage) if model in price else (0,0)
            add_point(point, read, usage['total']-read, *cost, usage['adjustment'] if model in price else usage['total'])
        report['periods'][interval].append({m:encode_point(p) for m,p in models.items()})
report['audit'] = source['audit']
print(json.dumps(report, ensure_ascii=False))
