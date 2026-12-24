# Especificación del portal de suscripciones

[`Suscripciones.tla`](Suscripciones.tla) describe en TLA+ cómo debe funcionar el sistema. TLC, su verificador, recorre todas las combinaciones de pasos dentro de unos tamaños pequeños y avisa si alguna rompe una regla.

## Qué puede pasar

| Quién | Acciones |
| --- | --- |
| Representante | Enviar un pago desde su enlace, para uno o varios de sus atletas |
| Administrador | Aprobar, rechazar o reabrir un pago; cargar uno a mano |
| Administrador | Inscribir, pausar, reanudar o cancelar a un atleta |
| Administrador | Cambiar precio, meses por período, descuentos y tasa del BCV; renovar enlaces |

Un pago pasa de pendiente a aprobado o rechazado, y solo vuelve a pendiente si se reabre.

## Qué se cumple siempre

| Regla | Significado |
| --- | --- |
| `SaldoCuadra` | El vencimiento es el inicio más los meses pagados más los meses en pausa |
| `UnPagoEnRevisionPorAtleta` | No hay dos pagos en revisión del mismo atleta |
| `SoloSusAtletas` | Nadie paga por atletas de otro representante |
| `NoSeCobraDosVecesElMismoMes` | Dos pagos aprobados no cubren el mismo mes |
| `ErrorSiempreReversible` | La última aprobación de un atleta se puede reabrir, salvo que ya tenga otro pago en revisión |
| `HistorialFijo` | Los pagos no se borran, su monto no cambia y los aprobados conservan su tasa |
| `TasaAlDia` | Un pago en bolívares en revisión usa la tasa cargada para su fecha |
| `SinTasaNoSeAprueba` | Sin esa tasa, un pago en bolívares no se aprueba |
| `PortalExigeEnlace` | Desde el portal solo se envía con el enlace vigente, no con uno renovado |
| `CanceladaEsFinal` | Una suscripción cancelada no vuelve |
| `TodoPagoSeRevisa` | Todo pago termina revisado, si el administrador atiende la cola |

`fallos/` guarda cuatro diseños descartados. TLC debe encontrar el error en cada uno; así se sabe que las reglas detectan algo.

## Cómo correrlo

```bash
# El modelo (Java 11+), medio minuto
curl -LO https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar
TLA2TOOLS=tla2tools.jar spec/comprobar.sh

# La base real contra el modelo (Rust 1.85+ y Postgres 15+, sin ser root)
cd tests/modelo && cargo test
```

Las pruebas en Rust levantan un Postgres temporal, aplican `migrations/` y repiten 60 recorridos al azar del modelo. Después de cada paso comparan el estado e intentan también lo que el modelo prohíbe. Si cambia `Suscripciones.tla`, hay que regenerar los recorridos con `spec/generar-trazas.sh`.

## Qué no cubre

- El tiempo va en meses. Los días se prueban con algunos casos en Rust; los de gracia y los descuentos por fechas, en `tests/db/rules.sql`.
- El modelo usa una sola fecha de pago. Qué tasa toca en fines de semana y feriados se prueba en `tests/db/rules.sql`.
- Que el dinero llegó al banco lo decide el administrador. Una referencia repetida solo da un aviso.
- Elegir a mano la fecha al reactivar se salta `SaldoCuadra` a propósito.
- Con un día de corte igual para todos (`cutoff_day`), el primer período puede durar menos de un mes y se cobra completo.
