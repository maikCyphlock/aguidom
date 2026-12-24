-------------------------------- MODULE ERP --------------------------------
(* El ERP une módulos que no se conocen entre sí. Aquí solo vive lo que     *)
(* cruza de uno a otro: vender y comprar, anular en ambos lados a la vez,   *)
(* traer pagos del portal, el doble toque y encender o apagar módulos.      *)
EXTENDS Comun

CONSTANTS
  Cuentas, MonedaDe, Montos, Tasas, Saldos, MaxMovs, ElConteoManda, TasaFija,
  Articulos, Personas, Cantidades, Existencias, MaxMovsInv,
  AnularCuidaExistencias, DevolverSoloLoPrestado,
  Pagos, MaxVersion, MaxDia,
  CuentaPortal, Formularios,
  Encendibles,   \* módulos que se encienden y apagan en esta prueba
  Iniciales,     \* módulos encendidos al empezar
  Usos,          \* operaciones que se prueban
  FormularioUnaVez, AnularEnAmbos, PortalSeCorrigeEnElPortal, PortalMiraLaVersion

VARIABLES hoy, tasa, movs, inv, grupo, lista, pago,
  ops,      \* cada operación y qué anotó en cada módulo (0 si nada)
  activos   \* módulos encendidos

D == INSTANCE Dinero
I == INSTANCE Inventario
A == INSTANCE Asistencia
P == INSTANCE Portal

deDinero == <<tasa, movs>>
deAsistencia == <<grupo, lista>>
vars == <<hoy, deDinero, inv, deAsistencia, pago, ops, activos>>

Op(f, m, i) == [form |-> f, mov |-> m, inv |-> i, pago |-> 0, version |-> 0]
Viva(o) == (o.mov # 0 /\ ~movs[o.mov].anulado) \/ (o.inv # 0 /\ ~inv[o.inv].anulado)

(* Cada formulario trae un código: un doble toque no anota dos veces.       *)
Nuevo(f) == FormularioUnaVez => \A k \in DOMAIN ops : ops[k].form # f
Guardar(o) == ops' = Append(ops, o)
Usa(u, modulos) == u \in Usos /\ modulos \subseteq activos

SoloDinero(f, accion) ==
  /\ Usa("dinero", {"dinero"}) /\ Nuevo(f) /\ accion
  /\ Guardar(Op(f, Len(movs) + 1, 0))
  /\ UNCHANGED <<hoy, inv, deAsistencia, pago, activos>>

SoloInventario(f, accion) ==
  /\ Usa("inventario", {"inventario"}) /\ Nuevo(f) /\ accion
  /\ Guardar(Op(f, 0, Len(inv) + 1))
  /\ UNCHANGED <<hoy, deDinero, deAsistencia, pago, activos>>

(* Vender y comprar: los dos módulos anotan, o no anota ninguno.            *)
Comerciar(f, dinero, inventario) ==
  /\ Usa("comercio", {"dinero", "inventario"}) /\ Nuevo(f) /\ dinero /\ inventario
  /\ Guardar(Op(f, Len(movs) + 1, Len(inv) + 1))
  /\ UNCHANGED <<hoy, deAsistencia, pago, activos>>

(* Si un módulo se niega, no se anula en ninguno. Se puede anular aunque el *)
(* módulo esté apagado: apagarlo lo esconde, no congela los errores.        *)
AnularOp(k) ==
  LET o == ops[k] IN
  /\ PortalSeCorrigeEnElPortal => o.pago = 0
  /\ Viva(o)
  /\ IF o.mov # 0 THEN D!Anular(o.mov) ELSE UNCHANGED deDinero
  /\ IF o.inv # 0 /\ (AnularEnAmbos \/ o.mov = 0) THEN I!AnularArt(o.inv) ELSE UNCHANGED inv
  /\ UNCHANGED <<hoy, deAsistencia, pago, ops, activos>>

(* El portal manda; el ERP solo copia lo aprobado. Va de a un pago: primero *)
(* anula lo que ya no vale y después anota lo que falta.                    *)
Copias(q) == {k \in DOMAIN ops : ops[k].pago = q /\ Viva(ops[k])}
Vigente(k) ==
  /\ pago[ops[k].pago].estado = "aprobado"
  /\ PortalMiraLaVersion => ops[k].version = pago[ops[k].pago].version
AlDia(q) == /\ \A k \in Copias(q) : Vigente(k)
            /\ pago[q].estado = "aprobado" => Copias(q) # {}
Traer(q) ==
  /\ Usa("portal", {"dinero", "portal"})
  /\ \/ \E k \in Copias(q) : ~Vigente(k) /\ D!Anular(ops[k].mov) /\ UNCHANGED ops
     \/ /\ pago[q].estado = "aprobado" /\ Copias(q) = {}
        /\ D!Anotar("entra", hoy, CuentaPortal, pago[q].monto)
        /\ Guardar([form |-> -(10 * q + pago[q].version), mov |-> Len(movs) + 1, inv |-> 0,
                    pago |-> q, version |-> pago[q].version])
  /\ UNCHANGED <<hoy, inv, deAsistencia, pago, activos>>

Encender(m) == activos' = (IF m \in activos THEN activos \ {m} ELSE activos \cup {m})
               /\ UNCHANGED <<hoy, deDinero, inv, deAsistencia, pago, ops>>
Dia == hoy < MaxDia /\ hoy' = hoy + 1
       /\ UNCHANGED <<deDinero, inv, deAsistencia, pago, ops, activos>>

Init == /\ hoy = 1 /\ D!Init /\ I!Init /\ A!Init /\ P!Init
        /\ ops = <<>> /\ activos = Iniciales

Next ==
  \/ Dia
  \/ \E m \in Encendibles : Encender(m)
  \/ \E d \in 1..hoy, v \in Tasas :
       /\ Usa("tasa", {"dinero"}) /\ D!CambiarTasa(d, v)
       /\ UNCHANGED <<hoy, inv, deAsistencia, pago, ops, activos>>
  \/ \E f \in Formularios :
       \/ \E d \in 1..hoy, c \in Cuentas, m \in Montos :
            \/ \E t \in {"entra", "sale"} : SoloDinero(f, D!Anotar(t, d, c, m))
            \/ \E a \in Cuentas : SoloDinero(f, D!Pasar(d, c, a, m))
            \/ \E a \in Articulos, n \in Cantidades :
                 \/ Comerciar(f, D!Anotar("entra", d, c, m), I!Sale(d, a, n))
                 \/ Comerciar(f, D!Anotar("sale", d, c, m), I!Entra(d, a, n))
       \/ \E c \in Cuentas, n \in Saldos : SoloDinero(f, D!ContarCaja(c, n))
       \/ \E a \in Articulos, n \in Existencias : SoloInventario(f, I!ContarArticulo(a, n))
       \/ \E a \in Articulos, p \in Personas, n \in Cantidades :
            SoloInventario(f, I!Prestar(a, p, n)) \/ SoloInventario(f, I!Devolver(a, p, n))
       \/ \E d \in 1..hoy, a \in Articulos, n \in Cantidades :
            SoloInventario(f, I!Entra(d, a, n)) \/ SoloInventario(f, I!Sale(d, a, n))
  \/ \E k \in DOMAIN ops : AnularOp(k)
  \/ \E q \in Pagos : Traer(q)
  \/ P!Next /\ UNCHANGED <<hoy, deDinero, inv, deAsistencia, ops, activos>>
  \/ Usa("asistencia", {"asistencia"}) /\ A!Next
       /\ UNCHANGED <<hoy, deDinero, inv, pago, ops, activos>>

Spec == Init /\ [][Next]_vars /\ \A q \in Pagos : WF_vars(Traer(q))

----------------------------------------------------------------------------
(* Desacople: visto desde dentro de cada módulo, el ERP no hace nada que el *)
(* módulo no permita por sí solo. Por eso lo probado en cada uno por        *)
(* separado sigue valiendo unido, y un módulo se puede cambiar por otro que *)
(* cumpla el mismo contrato.                                                *)
CumpleDinero     == D!Contrato
CumpleInventario == I!Contrato
CumpleAsistencia == A!Contrato
CumplePortal     == P!Contrato

(* Un módulo apagado no recibe nada nuevo y conserva lo que tenía.          *)
ApagadoNoAnota == [][
  /\ "dinero" \notin activos => Len(movs') = Len(movs) /\ tasa' = tasa
  /\ "inventario" \notin activos => Len(inv') = Len(inv)
  /\ "asistencia" \notin activos => UNCHANGED deAsistencia]_vars

(* Lo que cruza de un módulo a otro *)
UnaVezPorFormulario == \A j, k \in DOMAIN ops : j # k => ops[j].form # ops[k].form
AmbosONinguno ==
  \A k \in DOMAIN ops : ops[k].mov # 0 /\ ops[k].inv # 0
    => movs[ops[k].mov].anulado = inv[ops[k].inv].anulado
TodoTieneOperacion ==
  /\ \A i \in DOMAIN movs : \E k \in DOMAIN ops : ops[k].mov = i
  /\ \A i \in DOMAIN inv : \E k \in DOMAIN ops : ops[k].inv = i
UnaCopiaPorPago == \A q \in Pagos : Cardinality(Copias(q)) <= 1
AlDiaCuadra ==
  \A q \in Pagos : AlDia(q) /\ pago[q].estado = "aprobado"
    => \A k \in Copias(q) : movs[ops[k].mov].monto = pago[q].monto

(* Una copia vigente no se anula a mano: la siguiente lectura la volvería   *)
(* a traer y el error reaparecería solo. Se corrige en el portal.           *)
CopiaSoloCambiaPorElPortal == [][
  \A k \in DOMAIN ops : ops[k].pago # 0 /\ Viva(ops[k]) /\ Vigente(k)
    => ~movs'[ops[k].mov].anulado]_movs

(* El portal llega: cuando deja de cambiar, el ERP termina igual que él.    *)
ElPortalLlega == <>[](\A q \in Pagos : AlDia(q))
=============================================================================
