------------------------------- MODULE Portal -------------------------------
(* El portal de pagos visto desde fuera. Es otro sistema: el ERP lo lee y   *)
(* nunca lo cambia. Sus reglas están en spec/Suscripciones.tla.             *)
EXTENDS Integers
CONSTANTS Pagos, Montos, MaxVersion
VARIABLE pago   \* estado, monto y versión (cuándo se revisó por última vez)

Aprobar(q, m) ==
  /\ pago[q].estado = "pendiente" /\ pago[q].version < MaxVersion
  /\ pago' = [pago EXCEPT ![q] = [estado |-> "aprobado", monto |-> m, version |-> @.version + 1]]
Reabrir(q) == pago[q].estado = "aprobado" /\ pago' = [pago EXCEPT ![q].estado = "pendiente"]

Init == pago = [q \in Pagos |-> [estado |-> "pendiente", monto |-> 0, version |-> 0]]
Next == \E q \in Pagos : Reabrir(q) \/ \E m \in Montos : Aprobar(q, m)
Contrato == Init /\ [][Next]_pago
=============================================================================
