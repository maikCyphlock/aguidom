# Especificación del ERP

El ERP son módulos que no se conocen entre sí. Cada uno tiene su propia especificación en TLA+, que se comprueba sola, y [`ERP.tla`](ERP.tla) los une.

| Módulo | De qué se ocupa | Qué no sabe |
| --- | --- | --- |
| [`Dinero`](Dinero.tla) | Cuentas, tasa del día, entradas, salidas, pasar dinero, contar la caja | Qué se vende ni de dónde viene un pago |
| [`Inventario`](Inventario.tla) | Existencias, préstamos, contar el estante | Precios y cuentas |
| [`Asistencia`](Asistencia.tla) | Grupo y lista del día | Todo lo demás |
| [`Portal`](Portal.tla) | El portal de pagos, visto desde fuera | Que existe el ERP |

`ERP.tla` tiene solo lo que cruza de un módulo a otro: vender y comprar, anular en ambos lados, traer pagos del portal, el doble toque y encender o apagar módulos.

## Qué significa aquí "desacoplado"

Cada módulo define un `Contrato`: sus estados iniciales y los pasos que admite. TLC comprueba que el ERP completo cumple `CumpleDinero`, `CumpleInventario`, `CumpleAsistencia` y `CumplePortal`. Es decir, visto desde dentro de cada módulo, el ERP no hace nada que el módulo no permita por sí solo.

De ahí salen dos cosas: las reglas de los pasos probadas en un módulo suelto siguen valiendo al unirlo, y un módulo se puede cambiar por otro que cumpla el mismo contrato.

## Reglas que conviene conocer

- **Contar manda.** Al contar la caja o el estante, ese número pasa a ser la verdad. Anular o anotar después algo de una fecha anterior al conteo ya no mueve el saldo.
- **Se anula, no se borra.** Lo anotado no se edita. Anular deshace justo lo que hizo.
- **Vender y comprar es todo o nada.** Anotan el dinero y las existencias juntos, y se anulan juntos. Si el inventario no lo permite, el dinero tampoco se anula.
- **Los pagos del portal se corrigen en el portal.** Si se anularan a mano en el ERP, la siguiente lectura los volvería a traer.
- **Un pago reabierto y aprobado otra vez se vuelve a copiar.** El ERP compara la versión (cuándo se revisó), no solo el estado.
- **Apagar un módulo no borra nada.** Deja de recibir cosas nuevas, y lo viejo se puede anular.
- **Corregir una tasa no cambia lo ya anotado.**

Las reglas exactas están al final de cada archivo `.tla`.

## Cómo correrlo

```bash
# Java 11+; un minuto y medio
curl -LO https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar
TLA2TOOLS=tla2tools.jar erp/spec/comprobar.sh
```

`solo-*.cfg` prueba cada módulo por separado y `unido-*.cfg`, la unión. `fallos/` guarda ocho diseños descartados: en cada uno TLC tiene que encontrar el error, y así se sabe que las reglas detectan algo.

## Qué no cubre

- TLC recorre todo dentro de tamaños pequeños: hasta 4 anotaciones por módulo (6 con el portal) y 2 días. No es una demostración para cualquier tamaño.
- Los montos se eligen para dividir exacto; el redondeo se prueba en Rust.
- Una cuenta puede quedar en negativo: suele ser que falta anotar una entrada.
- Un solo grupo y un solo día de asistencia.
