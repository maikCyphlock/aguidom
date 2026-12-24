----------------------------- MODULE Inventario -----------------------------
(* Módulo de inventario: existencias, préstamos y conteos.                  *)
(* No sabe de precios ni de cuentas.                                        *)
EXTENDS Comun

CONSTANTS
  Articulos, Personas, Cantidades, Existencias, MaxDia, MaxMovsInv,
  AnularCuidaExistencias, DevolverSoloLoPrestado

VARIABLES
  hoy,   \* día actual; este módulo solo lo lee
  inv    \* todo lo anotado, en orden

EfectoArt(r) == IF r.tipo \in {"entra", "devuelve"} THEN r.cantidad ELSE -r.cantidad
ConteoArt(L, a) == Ultimo({i \in DOMAIN L : L[i].tipo = "cuenta" /\ L[i].articulo = a})
Existencia(L, a) ==
  LET k == ConteoArt(L, a)
      S == {i \in DOMAIN L : L[i].articulo = a /\ L[i].tipo # "cuenta"
                              /\ ~L[i].anulado /\ ~YaContado(L, i, k)}
  IN (IF k = 0 THEN 0 ELSE L[k].cantidad) + Suma([i \in S |-> EfectoArt(L[i])], S)

Prestado(L, a, p) ==
  LET S == {i \in DOMAIN L : L[i].articulo = a /\ L[i].persona = p}
  IN Suma([i \in S |-> -EfectoArt(L[i])], S)

Agregar(t, d, a, p, n) ==
  LET L == Append(inv, [tipo |-> t, dia |-> d, articulo |-> a, persona |-> p,
                        cantidad |-> n, anulado |-> FALSE])
  IN /\ Len(inv) < MaxMovsInv /\ d <= hoy
     /\ Existencia(L, a) >= 0
     /\ inv' = L

(* Acciones: lo que este módulo ofrece a los demás.                         *)
Entra(d, a, n) == Agregar("entra", d, a, "", n)
Sale(d, a, n) == Agregar("sale", d, a, "", n)
Prestar(a, p, n) == Agregar("presta", hoy, a, p, n)
Devolver(a, p, n) ==
  /\ DevolverSoloLoPrestado => Prestado(inv, a, p) >= n
  /\ Agregar("devuelve", hoy, a, p, n)
ContarArticulo(a, n) == Agregar("cuenta", hoy, a, "", n)

(* Un préstamo se cierra devolviendo; un conteo, contando otra vez.         *)
AnularArt(i) ==
  /\ i \in DOMAIN inv /\ ~inv[i].anulado /\ inv[i].tipo \in {"entra", "sale"}
  /\ LET L == [inv EXCEPT ![i].anulado = TRUE] IN
     /\ AnularCuidaExistencias => Existencia(L, inv[i].articulo) >= 0
     /\ inv' = L

Init == inv = <<>>
Next ==
  \/ \E d \in 1..MaxDia, a \in Articulos, n \in Cantidades : Entra(d, a, n) \/ Sale(d, a, n)
  \/ \E a \in Articulos, p \in Personas, n \in Cantidades : Prestar(a, p, n) \/ Devolver(a, p, n)
  \/ \E a \in Articulos, n \in Existencias : ContarArticulo(a, n)
  \/ \E i \in 1..MaxMovsInv : AnularArt(i)

Contrato == Init /\ [][Next]_inv
Dia == hoy < MaxDia /\ hoy' = hoy + 1 /\ UNCHANGED inv
Solo == Init /\ hoy = 1 /\ [][(Next /\ UNCHANGED hoy) \/ Dia]_<<hoy, inv>>

----------------------------------------------------------------------------
NuncaNegativas == \A a \in Articulos : Existencia(inv, a) >= 0
NadieDevuelveDeMas == \A a \in Articulos, p \in Personas : Prestado(inv, a, p) >= 0
HistorialFijo == [][SoloCrece(inv, inv')]_inv
AnularDeshaceJusto == [][
  \A i \in DOMAIN inv : SeAnula(inv, inv', i) =>
    \A a \in Articulos : Existencia(inv', a) = Existencia(inv, a)
      - (IF inv[i].articulo # a \/ YaContado(inv, i, ConteoArt(inv, a)) THEN 0 ELSE EfectoArt(inv[i]))]_inv
ContarFijaLaExistencia == [][
  Len(inv') > Len(inv) =>
    LET r == inv'[Len(inv')] IN r.tipo = "cuenta" => Existencia(inv', r.articulo) = r.cantidad]_inv
=============================================================================
