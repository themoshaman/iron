"""Independent libZ3 proof of candidate contract satisfaction, uniqueness,
and safe arithmetic on all reachable branches of the supported fragment."""
import json, sys, pathlib
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parent))
from ownership import solve
data=json.load(sys.stdin)
names={a['name']:'a'+str(i) for i,a in enumerate(data['args'])}
MAX=9007199254740991
def integer(x):
    return str(x) if x>=0 else '(- '+str(-x)+')'
def lower(n, env, guards=None, path='true'):
    kind=n['kind']
    if kind=='block':
        if n['lets']:raise ValueError('Unsupported binding')
        return lower(n['result'],env,guards,path)
    if kind=='literal':
        if type(n['value']) is bool:return 'true' if n['value'] else 'false'
        if type(n['value']) is not int:raise ValueError('Unsupported literal')
        return integer(n['value'])
    if kind=='var':return env[n['name']]
    if kind=='unary':
        op=n['op']
        if op not in ['-','not']:raise ValueError('Unsupported unary')
        term='('+op+' '+lower(n['arg'],env,guards,path)+')'
        if op=='-' and guards is not None:guards.append(f'(=> {path} (and (<= (- {MAX}) {term}) (<= {term} {MAX})))')
        return term
    if kind=='if':
        cond=lower(n['cond'],env,guards,path)
        a=lower(n['yes'],env,guards,f'(and {path} {cond})')
        b=lower(n['no'],env,guards,f'(and {path} (not {cond}))')
        return f'(ite {cond} {a} {b})'
    if kind=='binary':
        op=n['op']
        if op not in ['+','-','*','==','!=','<','<=','>','>=','and','or']:raise ValueError('Unsupported binary')
        a=lower(n['left'],env,guards,path)
        branch=f'(and {path} {a})' if op=='and' else f'(and {path} (not {a}))' if op=='or' else path
        b=lower(n['right'],env,guards,branch)
        term='('+{'==':'=','!=':'distinct'}.get(op,op)+' '+a+' '+b+')'
        if op in ['+','-','*'] and guards is not None:guards.append(f'(=> {path} (and (<= (- {MAX}) {term}) (<= {term} {MAX})))')
        return term
    raise ValueError('Unsupported AST node')
def both(clauses):
    return '(and '+' '.join(clauses)+')' if clauses else 'true'
pre='(set-option :timeout 5000)\n'
for arg in data['args']:
    var=names[arg['name']];lo,hi=arg['bounds']
    pre+=f'(declare-const {var} Int)\n(assert (and (<= {integer(lo)} {var}) (<= {var} {integer(hi)})))\n'
lo,hi=data['bounds'] or [-MAX,MAX]
guards=[]
term=lower(data['candidate'],names,guards)
def contract(output):
    env={**names,'output':output}
    return both([f'(<= {integer(lo)} {output})',f'(<= {output} {integer(hi)})']+[lower(ast,env) for ast in data['contracts']])
def prove(label,query,expected='unsat'):
    result=solve(query+'\n(check-sat)')
    if result!=expected:raise ValueError(label+' returned '+result)
    return {'obligation':label,'result':result}
properties=[
    prove('nonemptyInputDomain',pre,'sat'),
    prove('candidateSatisfiesAllContracts',pre+f'(assert (not {contract(term)}))'),
    prove('uniqueContractOutput',pre+'(declare-const y Int)\n(declare-const z Int)\n'+
          f'(assert (and {contract("y")} {contract("z")} (distinct y z)))'),
    prove('reachableCandidateArithmeticSafe',pre+f'(assert (not {both(guards)}))')
]
print(json.dumps({'engine':'Z3','status':'proved','properties':properties,'scope':'mathematical integer contracts and reachable safe-integer candidate arithmetic'}))
