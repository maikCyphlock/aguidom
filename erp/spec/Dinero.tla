------------------------------- MODULE Dinero -------------------------------
(* Módulo de dinero: cuentas, tasa del día, entradas, salidas y conteos.    *)
(* No sabe qué se vende ni de dónde viene un pago.                          *)
EXTENDS Comun

CONSTANTS
  Cuentas, MonedaDe,   \* cada cuenta es "usd" o "ves"
  Montos, Tasas, Saldos, MaxDia, MaxMovs,   \* tamaños al comprobar
  \* TRUE es lo que se quiere; FALSE, un diseño descartado (ver fallos/).
  ElConteoManda, TasaFija

VARIABLES
  hoy,   \* día actual; este módulo solo lo lee
  tasa,  \* tasa escrita para cada día; 0 si no hay
  movs   \* todo lo anotado, en orden

propias == <<tasa, movs>>

TasaDe(d) == LET S == {e \in 1..d : tasa[e] # 0} IN IF S = {} THEN 0 ELSE tasa[Ultimo(S)]
HayTasa(c, d) == MonedaDe[c] = "ves" => TasaDe(d) # 0

(* Lo que se calcula: el saldo nunca se guarda.                             *)
Efecto(r, c) ==
  (IF r.cuenta = c THEN IF r.tipo = "entra" THEN r.monto ELSE -r.monto ELSE 0)
  + (IF r.destino = c THEN r.llega ELSE 0)
Conteos(L, c) == {i \in DOMAIN L : L[i].tipo = "cuenta" /\ L[i].cuenta = c}
Conteo(L, c) == Ultimo(Conteos(L, c))
Saldo(L, c) ==
  LET k == Conteo(L, c)
      S == {i \in DOMAIN L : L[i].tipo # "cuenta" /\ ~L[i].anulado
                              /\ ~(ElConteoManda /\ YaContado(L, i, k))}
  IN (IF k = 0 THEN 0
      ELSE IF ElConteoManda THEN L[k].monto
      \* Diseño descartado: contar anota solo la diferencia de ese momento.
      ELSE Suma([i \in Conteos(L, c) |-> L[i].llega], Conteos(L, c)))
     + Suma([i \in S |-> Efecto(L[i], c)], S)

(* Lo que entró menos lo que salió, en dólares.                             *)
Resultado(L) ==
  LET S == {i \in DOMAIN L : ~L[i].anulado /\ L[i].tipo \in {"entra", "sale"}}
  IN Suma([i \in S |-> IF L[i].tipo = "entra" THEN L[i].base ELSE -L[i].base], S)

Mov(t, d, c, m) ==
  [tipo |-> t, dia |-> d, cuenta |-> c, monto |-> m, destino |-> "", llega |-> 0, anulado |-> FALSE,
   tasa |-> IF MonedaDe[c] = "ves" /\ t # "cuenta" THEN TasaDe(d) ELSE 0,
   base |-> IF MonedaDe[c] = "ves" THEN (IF t = "cuenta" THEN 0 ELSE m \div TasaDe(d)) ELSE m]

(* Acciones: lo que este módulo ofrece a los demás.                         *)
Anotar(t, d, c, m) ==
  /\ Len(movs) < MaxMovs /\ d <= hoy /\ HayTasa(c, d)
  /\ movs' = Append(movs, Mov(t, d, c, m)) /\ UNCHANGED tasa

Pasar(d, de, a, m) ==
  /\ Len(movs) < MaxMovs /\ d <= hoy /\ de # a /\ HayTasa(de, d) /\ HayTasa(a, d)
  /\ LET r == Mov("pasa", d, de, m) IN
     movs' = Append(movs, [r EXCEPT !.destino = a,
       !.llega = IF MonedaDe[a] = MonedaDe[de] THEN m
                 ELSE IF MonedaDe[a] = "ves" THEN m * TasaDe(d) ELSE r.base])
  /\ UNCHANGED tasa

ContarCaja(c, n) ==
  /\ Len(movs) < MaxMovs
  /\ movs' = Append(movs, [Mov("cuenta", hoy, c, n) EXCEPT !.llega = n - Saldo(movs, c)])
  /\ UNCHANGED tasa

(* Un error no se borra ni se edita. Un conteo no se anula: se cuenta otra vez. *)
Anular(i) ==
  /\ i \in DOMAIN movs /\ ~movs[i].anulado /\ movs[i].tipo # "cuenta"
  /\ movs' = [movs EXCEPT ![i].anulado = TRUE] /\ UNCHANGED tasa

(* Corregir una tasa vale para lo que se anote después.                     *)
CambiarTasa(d, v) ==
  /\ d <= hoy /\ v # tasa[d] /\ tasa' = [tasa EXCEPT ![d] = v]
  /\ movs' = IF TasaFija THEN movs
       ELSE [i \in DOMAIN movs |-> IF movs[i].tasa # 0 /\ movs[i].dia = d
              THEN [movs[i] EXCEPT !.tasa = v, !.base = movs[i].monto \div v] ELSE movs[i]]

Init == tasa = [d \in 1..MaxDia |-> 0] /\ movs = <<>>
Next ==
  \/ \E d \in 1..MaxDia, v \in Tasas : CambiarTasa(d, v)
  \/ \E d \in 1..MaxDia, c \in Cuentas, m \in Montos :
       \/ \E t \in {"entra", "sale"} : Anotar(t, d, c, m)
       \/ \E a \in Cuentas : Pasar(d, c, a, m)
  \/ \E c \in Cuentas, n \in Saldos : ContarCaja(c, n)
  \/ \E i \in 1..MaxMovs : Anular(i)

(* El contrato: lo que el módulo promete a quien lo use.                    *)
Contrato == Init /\ [][Next]_propias

(* El módulo solo, con su propio calendario.                                *)
Dia == hoy < MaxDia /\ hoy' = hoy + 1 /\ UNCHANGED propias
Solo == Init /\ hoy = 1 /\ [][(Next /\ UNCHANGED hoy) \/ Dia]_<<hoy, propias>>

----------------------------------------------------------------------------
SinTasaNoSeAnota ==
  \A i \in DOMAIN movs :
    MonedaDe[movs[i].cuenta] = "ves" /\ movs[i].tipo # "cuenta"
      => movs[i].tasa # 0 /\ movs[i].base * movs[i].tasa = movs[i].monto

HistorialFijo == [][SoloCrece(movs, movs')]_movs

(* Anular deshace justo lo que hizo, y no mueve lo que ya se contó.         *)
AnularDeshaceJusto == [][
  \A i \in DOMAIN movs : SeAnula(movs, movs', i) =>
    \A c \in Cuentas : Saldo(movs', c) = Saldo(movs, c)
      - (IF YaContado(movs, i, Conteo(movs, c)) THEN 0 ELSE Efecto(movs[i], c))]_movs

ContarFijaElSaldo == [][
  Len(movs') > Len(movs) =>
    LET r == movs'[Len(movs')] IN r.tipo = "cuenta" => Saldo(movs', r.cuenta) = r.monto]_movs

(* Pasar entre cuentas propias o contar la caja no es ganar ni gastar.      *)
PasarNoEsGanancia == [][
  (Len(movs') > Len(movs) /\ movs'[Len(movs')].tipo \in {"pasa", "cuenta"})
    => Resultado(movs') = Resultado(movs)]_movs
=============================================================================
