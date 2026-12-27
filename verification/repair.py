"""Independent SMT checks on the typed AST of a nonnegative product quotient."""
import sys, json, pathlib
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parent))
from ownership import solve
a,b=json.load(sys.stdin)
def require(ok):
    if not ok:raise ValueError('Outside the product quotient fragment')
require([x['name'] for x in a['args']]==[x['name'] for x in b['args']])
require([x['bounds'] for x in a['args']]==[x['bounds'] for x in b['args']])
names={arg['name']:'a'+str(i) for i,arg in enumerate(a['args'])}
def lower(n):
    kind=n['kind']
    if kind=='block':
        require(not n['lets'])
        return lower(n['result'])
    if kind=='var':return names[n['name']]
    if kind=='literal':
        require(type(n['value']) is int and n['value']>=0)
        return str(n['value'])
    if kind=='if':return '(ite '+' '.join(lower(n[k]) for k in ('cond','yes','no'))+')'
    require(kind=='binary' and n['op'] in ('==','/','+','*'))
    return '('+{'==':'=','/':'div'}.get(n['op'],n['op'])+' '+lower(n['left'])+' '+lower(n['right'])+')'
pre='(set-option :timeout 3000)\n'
for arg in a['args']:
    v=names[arg['name']]
    l,h=arg['bounds']
    require(0<=l<=h)
    pre+=f'(declare-const {v} Int)\n(assert (and (<= {l} {v}) (<= {v} {h})))\n'
old=lower(a['body'])
new=lower(b['body'])
den=lower(a['body']['result']['right'])
require(old.count('div')==1 and new.count('div')==1)
require(new==f'(ite (= {den} 0) 0 {old})')
props={'preservesDefined':f'(=> (> {den} 0) (= {new} {old}))',
       'zeroFallback':f'(=> (= {den} 0) (= {new} 0))',
       'nonnegative':f'(>= {new} 0)',
       'divisionGuard':f'(=> (not (= {den} 0)) (> {den} 0))'}
for name,prop in props.items():
    result=solve(pre+f'(assert (not {prop}))\n(check-sat)')
    if result!='unsat':raise ValueError(name+' returned '+result)
if solve(pre+f'(assert (= {den} 0))\n(check-sat)')!='sat':raise ValueError('Unreachable trap')
print(json.dumps(dict(engine='Z3',scope='nonnegative integer arithmetic',proved=list(props))))
