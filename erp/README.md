# ERP de Aguidom

Dinero, inventario con préstamos, personas y asistencia, en un solo programa y un solo archivo de datos. Es general: al empezar se elige "Club deportivo" u "Otro negocio", y las categorías, tipos de persona, datos, cuentas y grupos se cambian en Ajustes. Los módulos que no se usen se apagan.

Convive con el portal de pagos: el portal cobra las mensualidades y este ERP todavía no lee nada de él.

## Probarlo

Probado con Rust 1.97.

```bash
cd erp
cargo run --release -- --demo   # datos inventados, en demo.db
cargo run --release             # vacío, en erp.db
```

Abre http://127.0.0.1:4600 y crea tu contraseña.

Solo se ve en esa computadora. Con `--direccion 0.0.0.0:4600` se abre también desde el teléfono en la misma red, pero sin cifrado: úsalo solo en una red de confianza, y crea la contraseña antes de abrirlo.

Los datos son `erp.db`. En Ajustes, "Descargar copia" da un archivo completo sin la contraseña. Para recuperarla, pásala con `--db copia.db`; pedirá crear una contraseña nueva.

## Cómo está hecho

| Carpeta | Qué es | Especificación |
| --- | --- | --- |
| `crates/treasury` | Dinero: cuentas, tasa, movimientos | `spec/Dinero.tla` |
| `crates/inventory` | Inventario y préstamos | `spec/Inventario.tla` |
| `crates/attendance` | Asistencia | `spec/Asistencia.tla` |
| `crates/kernel` | Errores, números y esquema, sin reglas | |
| `src/ops.rs` | Lo que cruza entre módulos: vender, anular, doble toque, encender y apagar | `spec/ERP.tla` |
| `src/web` | Pantallas | |

Los tres módulos no dependen entre sí, y el compilador lo impide: cada uno es un paquete aparte. Para agregar uno, crea su paquete con sus tablas, escribe su `.tla` y únelo en `src/ops.rs`. Las pantallas sí leen de varios módulos a la vez.

## Pruebas

```bash
cargo test --workspace   # uno a dos minutos
```

`tests/spec.rs` repite 80 recorridos al azar de la especificación contra el código, compara el estado tras cada paso e intenta también lo que el modelo prohíbe. Si cambia un `.tla`, hay que correr `spec/comprobar.sh` y `spec/generar-trazas.sh`.
