--------------------------- MODULE Suscripciones ---------------------------
(* Portal de suscripciones de Club Aguidom: cómo debe comportarse.          *)
(*                                                                          *)
(* El representante sube el comprobante desde su enlace personal, el        *)
(* administrador lo revisa y, al aprobarlo, el vencimiento del atleta       *)
(* avanza. El tiempo se mide en meses enteros; los días de corte y de       *)
(* gracia quedan fuera y se prueban aparte.                                 *)
EXTENDS Integers, Sequences, FiniteSets

CONSTANTS
  Atletas, Representantes,
  RepDe,          \* de qué representante es cada atleta
  MaxMes,         \* hasta qué mes avanza el calendario al comprobar
  MaxPagos,       \* cuántos pagos se envían como mucho al comprobar
  MaxPeriodos,    \* cuántos períodos se pueden adelantar en un pago
  MaxEnlaces,     \* cuántos enlaces recibe cada representante como mucho
  Precios, Intervalos, Descuentos, Tasas, Monedas,   \* valores que puede tomar cada parámetro
  \* Reglas del diseño. TRUE es lo que se quiere. FALSE describe la primera
  \* versión de la base y sirve para ver el fallo que producía.
  MesesFijosAlEnviar,
  PausaCongelaSaldo,
  ReabrirTrasPausa,
  ReabrirActualizaTasa

ASSUME RepDe \in [Atletas -> Representantes]

VARIABLES
  hoy,        \* mes actual
  precio,     \* precio de un período (parámetro)
  intervalo,  \* meses que dura un período (parámetro)
  descuento,  \* descuento por período de cada atleta (parámetro)
  enlace,     \* número del enlace personal vigente de cada representante
  tasa,       \* tasa del BCV para la fecha de los pagos; 0 si falta
  sub,        \* suscripción de cada atleta
  pagos       \* pagos enviados, en orden

vars == <<hoy, precio, intervalo, descuento, enlace, tasa, sub, pagos>>

Max(a, b) == IF a > b THEN a ELSE b

RECURSIVE Suma(_, _)
Suma(f, S) == IF S = {} THEN 0
              ELSE LET x == CHOOSE x \in S : TRUE IN f[x] + Suma(f, S \ {x})

Ids == 1..Len(pagos)
Cubre(p) == DOMAIN pagos[p].items
SinSub == [estado |-> "ninguna", vence |-> 0, pausadaEn |-> 0,
           inicio |-> 0, mesesPausada |-> 0]

----------------------------------------------------------------------------
(* Parámetros: el administrador los cambia cuando quiera.                   *)

CambiarPrecio(v) ==
  /\ v # precio /\ precio' = v
  /\ UNCHANGED <<hoy, intervalo, descuento, enlace, sub, pagos, tasa>>

CambiarIntervalo(v) ==
  /\ v # intervalo /\ intervalo' = v
  /\ UNCHANGED <<hoy, precio, descuento, enlace, sub, pagos, tasa>>

CambiarDescuento(a, v) ==
  /\ sub[a].estado \in {"activa", "pausada"}
  /\ v # descuento[a] /\ descuento' = [descuento EXCEPT ![a] = v]
  /\ UNCHANGED <<hoy, precio, intervalo, enlace, sub, pagos, tasa>>

(* Renovar crea un enlace y anula el anterior. Siempre hay uno vigente.     *)
RenovarEnlace(r) ==
  /\ enlace[r] < MaxEnlaces /\ enlace' = [enlace EXCEPT ![r] = @ + 1]
  /\ UNCHANGED <<hoy, precio, intervalo, descuento, sub, pagos, tasa>>

(* Una tasa nueva o corregida (0 es que falta) recalcula solo lo que sigue  *)
(* en revisión. Los pagos aprobados conservan la suya.                      *)
CambiarTasa(v) ==
  /\ v # tasa /\ tasa' = v
  /\ pagos' = [p \in DOMAIN pagos |->
       IF pagos[p].moneda = "ves" /\ pagos[p].estado = "pendiente"
       THEN [pagos[p] EXCEPT !.tasa = v] ELSE pagos[p]]
  /\ UNCHANGED <<hoy, precio, intervalo, descuento, enlace, sub>>

----------------------------------------------------------------------------
(* Suscripciones                                                            *)

Inscribir(a) ==
  /\ sub[a].estado = "ninguna"
  /\ sub' = [sub EXCEPT ![a] = [SinSub EXCEPT !.estado = "activa",
                                              !.vence = hoy, !.inicio = hoy]]
  /\ UNCHANGED <<hoy, precio, intervalo, descuento, enlace, pagos, tasa>>

Pausar(a) ==
  /\ sub[a].estado = "activa"
  /\ sub' = [sub EXCEPT ![a].estado = "pausada", ![a].pausadaEn = hoy]
  /\ UNCHANGED <<hoy, precio, intervalo, descuento, enlace, pagos, tasa>>

(* La pausa congela el saldo: quien debía dos meses sigue debiendo dos, y   *)
(* quien tenía dos adelantados los conserva. Es lo que pasa si el           *)
(* administrador no elige otra fecha; elegirla es un ajuste a mano.         *)
Reanudar(a) ==
  LET meses == hoy - sub[a].pausadaEn IN
  /\ sub[a].estado = "pausada"
  /\ sub' = [sub EXCEPT
       ![a].estado = "activa",
       ![a].pausadaEn = 0,
       ![a].mesesPausada = @ + meses,
       ![a].vence = IF PausaCongelaSaldo THEN @ + meses ELSE Max(@, hoy)]
  /\ UNCHANGED <<hoy, precio, intervalo, descuento, enlace, pagos, tasa>>

Cancelar(a) ==
  /\ sub[a].estado \in {"activa", "pausada"}
  /\ sub' = [sub EXCEPT ![a].estado = "cancelada", ![a].pausadaEn = 0]
  /\ UNCHANGED <<hoy, precio, intervalo, descuento, enlace, pagos, tasa>>

----------------------------------------------------------------------------
(* Pagos                                                                    *)

EnRevision(a) == \E p \in Ids : pagos[p].estado = "pendiente" /\ a \in Cubre(p)

(* Una transferencia puede cubrir a varios hermanos. El monto y los meses   *)
(* se copian al enviar: cambiar un parámetro después no los toca.           *)
PuedeEnviar(r, S) ==
  /\ S # {}
  /\ \A a \in S : /\ RepDe[a] = r
                  /\ sub[a].estado = "activa"
                  /\ ~EnRevision(a)

(* k es el enlace con que se envía; 0 si lo carga el administrador.         *)
Enviar(r, S, n, k, moneda) ==
  /\ Len(pagos) < MaxPagos
  /\ k \in {0, enlace[r]}
  /\ PuedeEnviar(r, S)
  /\ pagos' = Append(pagos,
       [estado |-> "pendiente", rep |-> r, enlace |-> k,
        moneda |-> moneda, tasa |-> IF moneda = "ves" THEN tasa ELSE 0,
        items |-> [a \in S |->
          [periodos |-> n,
           meses    |-> n * intervalo,
           monto    |-> n * Max(0, precio - descuento[a]),
           desde    |-> 0, hasta |-> 0]]])
  /\ UNCHANGED <<hoy, precio, intervalo, descuento, enlace, sub, tasa>>

PuedeAprobar(p) ==
  /\ pagos[p].estado = "pendiente"
  /\ pagos[p].moneda = "ves" => pagos[p].tasa # 0
  /\ \A a \in Cubre(p) : sub[a].estado # "cancelada"

Aprobar(p) ==
  LET meses(a) == IF MesesFijosAlEnviar THEN pagos[p].items[a].meses
                  ELSE pagos[p].items[a].periodos * intervalo
  IN
  /\ PuedeAprobar(p)
  /\ sub' = [a \in Atletas |->
       IF a \in Cubre(p) THEN [sub[a] EXCEPT !.vence = @ + meses(a)] ELSE sub[a]]
  /\ pagos' = [pagos EXCEPT
       ![p].estado = "aprobado",
       ![p].items = [a \in Cubre(p) |->
          [@[a] EXCEPT !.desde = sub[a].vence, !.hasta = sub[a].vence + meses(a)]]]
  /\ UNCHANGED <<hoy, precio, intervalo, descuento, enlace, tasa>>

PuedeRechazar(p) == pagos[p].estado = "pendiente"

Rechazar(p) ==
  /\ PuedeRechazar(p)
  /\ pagos' = [pagos EXCEPT ![p].estado = "rechazado"]
  /\ UNCHANGED <<hoy, precio, intervalo, descuento, enlace, sub, tasa>>

(* Reabrir devuelve a la cola un pago ya revisado. Si estaba aprobado, el   *)
(* vencimiento retrocede lo mismo que avanzó; va primero el más reciente.   *)
EsUltimo(p) ==
  \A a \in Cubre(p) : ~\E q \in Ids :
    /\ q # p /\ pagos[q].estado = "aprobado" /\ a \in Cubre(q)
    /\ pagos[q].items[a].desde > pagos[p].items[a].desde

PuedeReabrir(p) ==
  /\ pagos[p].estado # "pendiente"
  /\ \A a \in Cubre(p) : ~EnRevision(a)
  /\ pagos[p].estado = "aprobado" =>
       /\ EsUltimo(p)
       /\ ReabrirTrasPausa \/ \A a \in Cubre(p) : sub[a].vence = pagos[p].items[a].hasta

Reabrir(p) ==
  /\ PuedeReabrir(p)
  /\ sub' = [a \in Atletas |->
       IF a \in Cubre(p)
       THEN [sub[a] EXCEPT !.vence = @ - (pagos[p].items[a].hasta - pagos[p].items[a].desde)]
       ELSE sub[a]]
  /\ pagos' = [pagos EXCEPT
       ![p].estado = "pendiente",
       ![p].tasa = IF pagos[p].moneda = "ves" /\ ReabrirActualizaTasa THEN tasa ELSE @,
       ![p].items = [a \in Cubre(p) |-> [@[a] EXCEPT !.desde = 0, !.hasta = 0]]]
  /\ UNCHANGED <<hoy, precio, intervalo, descuento, enlace, tasa>>

PasarMes ==
  /\ hoy < MaxMes /\ hoy' = hoy + 1
  /\ UNCHANGED <<precio, intervalo, descuento, enlace, sub, pagos, tasa>>

----------------------------------------------------------------------------
Init ==
  /\ hoy = 0
  /\ precio \in Precios /\ intervalo \in Intervalos
  /\ descuento = [a \in Atletas |-> 0]
  /\ enlace = [r \in Representantes |-> 1]
  /\ tasa = 0
  /\ sub = [a \in Atletas |-> SinSub]
  /\ pagos = <<>>

Next ==
  \/ PasarMes
  \/ \E v \in Precios : CambiarPrecio(v)
  \/ \E v \in Intervalos : CambiarIntervalo(v)
  \/ \E a \in Atletas, v \in Descuentos : CambiarDescuento(a, v)
  \/ \E r \in Representantes : RenovarEnlace(r)
  \/ \E v \in Tasas \cup {0} : CambiarTasa(v)
  \/ \E a \in Atletas : Inscribir(a) \/ Pausar(a) \/ Reanudar(a) \/ Cancelar(a)
  \/ \E r \in Representantes, S \in SUBSET Atletas, n \in 1..MaxPeriodos,
        k \in 0..MaxEnlaces, m \in Monedas : Enviar(r, S, n, k, m)
  \/ \E p \in Ids : Aprobar(p) \/ Rechazar(p) \/ Reabrir(p)

(* Supuesto sobre las personas: el administrador termina revisando todo.    *)
Revisar(p) == p \in Ids /\ (Aprobar(p) \/ Rechazar(p))
Spec == Init /\ [][Next]_vars /\ \A p \in 1..MaxPagos : WF_vars(Revisar(p))

----------------------------------------------------------------------------
(* Lo que siempre debe cumplirse                                            *)

TiposCorrectos ==
  /\ hoy \in 0..MaxMes /\ precio \in Precios /\ intervalo \in Intervalos
  /\ descuento \in [Atletas -> Descuentos \cup {0}]
  /\ enlace \in [Representantes -> 1..MaxEnlaces]
  /\ tasa \in Tasas \cup {0}
  /\ \A a \in Atletas :
       /\ sub[a].estado \in {"ninguna", "activa", "pausada", "cancelada"}
       /\ sub[a].vence >= sub[a].inicio
  /\ \A p \in Ids : pagos[p].estado \in {"pendiente", "aprobado", "rechazado"}

Aprobados(a) == {p \in Ids : pagos[p].estado = "aprobado" /\ a \in Cubre(p)}

(* La regla central. El vencimiento sale de sumar los meses pagados y los   *)
(* meses en pausa: nadie gana ni pierde meses por ningún camino.            *)
SaldoCuadra ==
  \A a \in Atletas :
    sub[a].vence = sub[a].inicio + sub[a].mesesPausada
                 + Suma([p \in Aprobados(a) |-> pagos[p].items[a].meses], Aprobados(a))

UnPagoEnRevisionPorAtleta ==
  \A p, q \in Ids :
    (p # q /\ pagos[p].estado = "pendiente" /\ pagos[q].estado = "pendiente")
      => Cubre(p) \cap Cubre(q) = {}

SoloSusAtletas == \A p \in Ids : \A a \in Cubre(p) : RepDe[a] = pagos[p].rep

NoSeCobraDosVecesElMismoMes ==
  \A a \in Atletas : \A p, q \in Aprobados(a) :
    p # q => \/ pagos[p].items[a].hasta <= pagos[q].items[a].desde
             \/ pagos[q].items[a].hasta <= pagos[p].items[a].desde

MontosNoNegativos == \A p \in Ids : \A a \in Cubre(p) : pagos[p].items[a].monto >= 0

(* Lo que está en revisión se compara con la tasa cargada, no con otra.    *)
TasaAlDia ==
  \A p \in Ids : (pagos[p].estado = "pendiente" /\ pagos[p].moneda = "ves")
    => pagos[p].tasa = tasa

SinTasaNoSeAprueba ==
  \A p \in Ids : (pagos[p].estado = "aprobado" /\ pagos[p].moneda = "ves")
    => pagos[p].tasa # 0

ErrorSiempreReversible ==
  \A p \in Ids : 
    (/\ pagos[p].estado = "aprobado" /\ EsUltimo(p)
     /\ \A a \in Cubre(p) : ~EnRevision(a)) => PuedeReabrir(p)

(* Lo que ningún paso puede hacer                                           *)

HistorialFijo ==
  [][\A p \in Ids :
      /\ p \in 1..Len(pagos')
      /\ pagos'[p].rep = pagos[p].rep /\ DOMAIN pagos'[p].items = Cubre(p)
      /\ \A a \in Cubre(p) : pagos'[p].items[a].monto = pagos[p].items[a].monto
      /\ (pagos[p].estado = "aprobado" /\ pagos'[p].estado = "aprobado")
           => pagos'[p].tasa = pagos[p].tasa
      /\ <<pagos[p].estado, pagos'[p].estado>> \in
           {<<"pendiente", "pendiente">>, <<"pendiente", "aprobado">>,
            <<"pendiente", "rechazado">>, <<"aprobado", "aprobado">>,
            <<"aprobado", "pendiente">>, <<"rechazado", "pendiente">>,
            <<"rechazado", "rechazado">>}]_vars

PortalExigeEnlace ==
  [][Len(pagos') > Len(pagos) =>
       LET nuevo == pagos'[Len(pagos')]
       IN nuevo.enlace # 0 => nuevo.enlace = enlace[nuevo.rep]]_vars

CanceladaEsFinal ==
  [][\A a \in Atletas : sub[a].estado = "cancelada" => sub'[a].estado = "cancelada"]_vars

(* Lo que tarde o temprano debe pasar                                       *)
TodoPagoSeRevisa ==
  \A p \in 1..MaxPagos :
    (p \in Ids /\ pagos[p].estado = "pendiente")
      ~> (p \in Ids /\ pagos[p].estado # "pendiente")
=============================================================================
