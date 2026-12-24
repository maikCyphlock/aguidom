#!/usr/bin/env bash
# Comprueba el modelo con TLC. Uso: TLA2TOOLS=ruta/tla2tools.jar erp/spec/comprobar.sh
# Descarga: https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar
set -uo pipefail
jar="$(realpath "${TLA2TOOLS:?indica la ruta de tla2tools.jar}")"
cd "$(dirname "$0")"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
tlc() { # nombre, código esperado (0 cumple; 12 y 13 violan una regla)
  mkdir -p "$tmp/$1"
  local modelo=MC
  case "$(basename "$1")" in solo-dinero*) modelo=MCDinero ;; solo-inventario*) modelo=Inventario ;; solo-asistencia*) modelo=Asistencia ;; esac
  java -XX:+UseParallelGC -Djava.io.tmpdir="$tmp/$1" -cp "$jar" tlc2.TLC -workers 1 \
    -metadir "$tmp/$1/estados" -config "$1.cfg" "$modelo.tla" >"$tmp/$1/salida" 2>&1
  local r=$?
  if [[ " $2 " == *" $r "* ]]; then echo "ok    $1: $(grep -m1 'violated' "$tmp/$1/salida" || grep 'distinct states found' "$tmp/$1/salida" | tail -1)"
  else echo "FALLA $1 (código $r)"; grep -v '^Picked' "$tmp/$1/salida" | tail -40; return 1; fi
}
mal=0; pids=()
for c in *.cfg; do [ "$c" = trazas.cfg ] || { tlc "${c%.cfg}" 0 & pids+=($!); }; done
for p in "${pids[@]}"; do wait "$p" || mal=1; done
# Diseños descartados: aquí TLC tiene que encontrar el fallo.
for c in fallos/*.cfg; do tlc "${c%.cfg}" "12 13" || mal=1; done
exit $mal
