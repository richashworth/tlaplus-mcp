---- MODULE Counter ----
EXTENDS Naturals
VARIABLE x
vars == x
Init == x = 0
Next == x' = IF x = 3 THEN 0 ELSE x + 1
Spec == Init /\ [][Next]_vars /\ WF_vars(Next)
TypeOK == x \in 0..3
Small == x < 3
Reaches5 == <>(x = 5)
====
