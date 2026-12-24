------------------------------- MODULE Comun -------------------------------
(* Piezas que usan los módulos. No tiene estado ni reglas de negocio.       *)
EXTENDS Integers, Sequences, FiniteSets

RECURSIVE Suma(_, _)
Suma(f, S) == IF S = {} THEN 0
              ELSE LET x == CHOOSE x \in S : TRUE IN f[x] + Suma(f, S \ {x})
Ultimo(S) == IF S = {} THEN 0 ELSE CHOOSE x \in S : \A y \in S : y <= x

(* Contar la caja o el estante fija la verdad en ese momento. Lo anotado    *)
(* antes, o con fecha anterior, ya estaba incluido en lo que se contó.      *)
YaContado(L, i, k) == k # 0 /\ (i < k \/ L[i].dia < L[k].dia)

(* Un registro solo crece, y lo anotado solo puede pasar a anulado.         *)
SoloCrece(antes, ahora) ==
  /\ Len(ahora) >= Len(antes)
  /\ \A i \in DOMAIN antes :
       ahora[i] = antes[i] \/ ahora[i] = [antes[i] EXCEPT !.anulado = TRUE]
SeAnula(antes, ahora, i) == i \in DOMAIN antes /\ ahora[i].anulado /\ ~antes[i].anulado
=============================================================================
