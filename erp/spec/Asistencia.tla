----------------------------- MODULE Asistencia -----------------------------
(* Módulo de asistencia: un grupo y su lista de un día.                     *)
CONSTANT Personas
VARIABLES
  grupo,  \* quiénes están en el grupo
  lista   \* "sin", "vino" o "falto"
propias == <<grupo, lista>>

CambiarGrupo(S) == S # grupo /\ grupo' = S /\ UNCHANGED lista
(* Guardar otra vez corrige la lista de ese día.                            *)
PasarLista(S) ==
  /\ S \subseteq grupo
  /\ lista' = [p \in Personas |->
       IF p \in grupo THEN (IF p \in S THEN "vino" ELSE "falto") ELSE lista[p]]
  /\ UNCHANGED grupo

Init == grupo = {} /\ lista = [p \in Personas |-> "sin"]
Next == \E S \in SUBSET Personas : CambiarGrupo(S) \/ PasarLista(S)
Contrato == Init /\ [][Next]_propias
Solo == Contrato
----------------------------------------------------------------------------
(* Sacar a alguien del grupo no borra sus asistencias.                      *)
SalirNoBorra == [][\A p \in Personas : p \notin grupo => lista'[p] = lista[p]]_lista
=============================================================================
