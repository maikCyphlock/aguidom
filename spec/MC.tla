---- MODULE MC ----
(* Tamaños con los que TLC recorre el modelo. *)
EXTENDS Suscripciones
RepDosFamilias == [a \in Atletas |-> IF a = "caro" THEN "rep2" ELSE "rep1"]
RepUnaFamilia == [a \in Atletas |-> "rep1"]
====
