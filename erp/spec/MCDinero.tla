------------------------------ MODULE MCDinero ------------------------------
EXTENDS Dinero
DosMonedas == [c \in Cuentas |-> IF c = "banco" THEN "ves" ELSE "usd"]
=============================================================================
