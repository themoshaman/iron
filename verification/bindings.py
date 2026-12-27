"""Local binding and value snapshots, separate from the exclusive edit state model."""
from ownership import solve
theory="""
(set-logic QF_AUFLIA)
(declare-const src Int)
(declare-const dst Int)
(declare-const k Int)
(declare-const idx Int)
(declare-const v Int)
(declare-const env (Array Int Int))
(declare-const live (Array Int Bool))
(declare-const data (Array Int Int))
(declare-const mutable (Array Int Bool))
(define-fun ok () Bool (and (select live src) (not (select live dst))
  (not (select mutable (select env src)))))
(define-fun after () (Array Int Bool) (store (store live src false) dst true))
(define-fun moved () (Array Int Int) (store env dst (select env src)))
(define-fun updated () (Array Int Int) (store data idx v))
"""
def obligation(label,pre,claim,expect='unsat'):
    base=theory+'(assert ok)\n(assert '+pre+')\n'
    if solve(base+'(check-sat)')!='sat':raise AssertionError('vacuous premise')
    result=solve(base+'(assert (not '+claim+'))\n(check-sat)')
    if result!=expect:raise AssertionError((label,result))
    print('PASS ',result.ljust(5),label)
if __name__=='__main__':
    obligation('source inaccessible after move','true','(not (select after src))')
    obligation('destination receives same value','true','(and (select after dst) (= (select moved dst) (select env src)))')
    obligation('move cannot create a mutable alias','true','(not (select mutable (select moved dst)))')
    obligation('unrelated names keep their state','(and (distinct k src) (distinct k dst))',
               '(and (= (select live k) (select after k)) (= (select moved k) (select env k)))')
    obligation('a frozen alias still sees its old contents','(and (= (select env k) (select env src)) (distinct v (select data idx)))',
               '(distinct (select updated idx) (select data idx))')
    obligation('negative control, forgot to consume source','true','(not (select (store live dst true) src))','sat')
