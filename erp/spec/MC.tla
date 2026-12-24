--------------------------------- MODULE MC ---------------------------------
(* Tamaños pequeños para que TLC recorra todas las combinaciones.           *)
EXTENDS ERP
UnaMoneda == [c \in Cuentas |-> "usd"]
DosMonedas == [c \in Cuentas |-> IF c = "banco" THEN "ves" ELSE "usd"]
=============================================================================
