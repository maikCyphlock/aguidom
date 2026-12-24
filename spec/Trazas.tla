------------------------------ MODULE Trazas ------------------------------
(* Genera recorridos al azar del modelo. Las pruebas de tests/modelo los    *)
(* repiten contra la base real y comparan el estado después de cada paso.   *)
EXTENDS MC

VARIABLE paso   \* qué se hizo, y qué permite el modelo a continuación

Permite == [
  pagos |-> [p \in Ids |-> [aprobar  |-> PuedeAprobar(p),
                            rechazar |-> PuedeRechazar(p),
                            reabrir  |-> PuedeReabrir(p)]],
  enviar |-> [a \in Atletas |-> PuedeEnviar(RepDe[a], {a})]]

Paso(op, args) == paso' = [op |-> op, args |-> args, permite |-> Permite']

InitT == Init /\ paso = [op |-> "Inicio", args |-> <<>>, permite |-> Permite]

NextT ==
  \/ PasarMes /\ Paso("PasarMes", <<>>)
  \/ \E v \in Precios : CambiarPrecio(v) /\ Paso("CambiarPrecio", <<v>>)
  \/ \E v \in Intervalos : CambiarIntervalo(v) /\ Paso("CambiarIntervalo", <<v>>)
  \/ \E a \in Atletas, v \in Descuentos :
       CambiarDescuento(a, v) /\ Paso("CambiarDescuento", <<a, v>>)
  \/ \E r \in Representantes : RenovarEnlace(r) /\ Paso("RenovarEnlace", <<r>>)
  \/ \E v \in Tasas \cup {0} : CambiarTasa(v) /\ Paso("CambiarTasa", <<v>>)
  \/ \E a \in Atletas : Inscribir(a) /\ Paso("Inscribir", <<a>>)
  \/ \E a \in Atletas : Pausar(a) /\ Paso("Pausar", <<a>>)
  \/ \E a \in Atletas : Reanudar(a) /\ Paso("Reanudar", <<a>>)
  \/ \E a \in Atletas : hoy > 4 /\ Cancelar(a) /\ Paso("Cancelar", <<a>>)
  \/ \E r \in Representantes, S \in SUBSET Atletas, n \in 1..MaxPeriodos,
        k \in 0..MaxEnlaces, m \in Monedas :
          Enviar(r, S, n, k, m) /\ Paso("Enviar", <<r, S, n, k, m>>)
  \/ \E p \in Ids : Aprobar(p) /\ Paso("Aprobar", <<p>>)
  \/ \E p \in Ids : Rechazar(p) /\ Paso("Rechazar", <<p>>)
  \/ \E p \in Ids : Reabrir(p) /\ Paso("Reabrir", <<p>>)
=============================================================================
