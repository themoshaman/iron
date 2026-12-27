"""SMT obligations for the IRON scalar-list edit model, plus negative controls.

The machine has one fresh workspace per edit. Names resolve to immutable values.
A loan exists only in the write grammar. A set has no operation for publishing
the workspace or a reference to it. Closing consumes the token.
"""
import ctypes as c
from ctypes.util import find_library
import os

lib = c.CDLL(os.environ.get('IRON_Z3') or find_library('z3') or 'libz3.so.4')
def z(name, restype, *args):
    f = getattr(lib, 'Z3_'+name)
    f.restype, f.argtypes = restype, args
    return f

P, S = c.c_void_p, c.c_char_p
run = z('eval_smtlib2_string', S, P, S)
def solve(query):
    cfg = z('mk_config', P)()
    ctx = z('mk_context', P, P)(cfg)
    z('del_config',None,P)(cfg)
    try:
        return run(ctx,query.encode()).decode().strip()
    finally:
        z('del_context',None,P)(ctx)

PRELUDE = """
(set-logic QF_AUFLIA)
(declare-const owner Bool)
(declare-const loan Bool)
(declare-const sealed Bool)
(declare-const n Int)
(declare-const i Int)
(declare-const j Int)
(declare-const value Int)
(declare-const original (Array Int Int))
(declare-const work (Array Int Int))
(declare-const original0 (Array Int Int))
(define-fun state ((a Bool) (b Bool) (c Bool)) Bool
  (and (or a b c) (not (and a b)) (not (and b c)) (not (and a c))))
(define-fun inside ((k Int)) Bool (and (<= 0 k) (< k n)))
(define-fun inv ((a Bool) (b Bool) (c Bool) (old (Array Int Int)) (tmp (Array Int Int))) Bool
  (and (>= n 0) (state a b c) (= old original0)
       (=> (not (inside j)) (= (select tmp j) (select original0 j)))))
(define-fun valid () Bool (inv owner loan sealed original work))
(define-fun canWrite () Bool (and loan (inside i)))
(define-fun next () (Array Int Int) (store work i value))
"""

def check(name, hypothesis, conclusion, expected='unsat'):
    query = PRELUDE+f'(assert {hypothesis})\n'
    if solve(query+'(check-sat)') != 'sat':
        raise AssertionError(name+' has an unreachable premise')
    result = solve(query+f'(assert (not {conclusion}))\n(check-sat)')
    if result != expected:
        raise AssertionError((name,expected,result))
    print('PASS ',result.ljust(5),name)

if __name__ == '__main__':
    check('fresh clone establishes invariant', '(>= n 0)', '(inv true false false original0 original0)')
    check('opening transfers exclusive access', '(and valid owner)', '(inv false true false original work)')
    check('indexed write preserves invariant', '(and valid canWrite)', '(inv owner loan sealed original next)')
    check('unrelated positions are unchanged', '(and valid canWrite (distinct i j))',
          '(= (select next j) (select work j))')
    check('write reads back the assigned value', '(and valid canWrite)', '(= (select next i) value)')
    check('closing consumes the loan', '(and valid loan)', '(inv false false true original work)')
    check('sealed workspace has no writer', '(and valid sealed)', '(and (not owner) (not canWrite))')
    check('a writer excludes parent and publication', '(and valid canWrite)', '(and (not owner) (not sealed))')
    check('invalid index cannot commit', '(and valid (not (inside i)))', '(not canWrite)')
    check('negative control, owner retained during edit', '(and valid owner)', '(inv true true false original work)','sat')
    check('negative control, missing bounds check', '(and valid loan)', '(inv owner loan sealed original next)','sat')
    check('negative control, original aliases writes', '(and valid canWrite)', '(inv owner loan sealed next next)','sat')
