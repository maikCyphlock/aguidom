#!/usr/bin/env bash
# Comprueba el modelo con TLC. Uso: TLA2TOOLS=ruta/tla2tools.jar spec/comprobar.sh
# Descarga: https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar
set -uo pipefail
cd "$(dirname "$0")"
jar="$(realpath "${TLA2TOOLS:?indica la ruta de tla2tools.jar}" 2>/dev/null)"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
tlc() { # nombre, código de salida esperado (0 cumple, 12 viola una regla)
  mkdir -p "$tmp/$1"
  java -XX:+UseParallelGC -Djava.io.tmpdir="$tmp/$1" -cp "$jar" tlc2.TLC -workers 2 \
    -metadir "$tmp/$1/estados" -config "$1.cfg" MC.tla >"$tmp/$1/salida" 2>&1
  local r=$?
  if [ $r -eq "$2" ]; then echo "ok    $1: $(grep 'distinct states found' "$tmp/$1/salida" | tail -1)"
  else echo "FALLA $1 (código $r)"; tail -40 "$tmp/$1/salida"; return 1; fi
}
tlc historial 0 & a=$!; tlc familias 0 & b=$!; tlc parametros 0 & c=$!; tlc tasas 0 & d=$!
mal=0; for p in $a $b $c $d; do wait $p || mal=1; done
# Diseños descartados: aquí TLC tiene que encontrar el fallo.
for f in intervalo pausa reabrir tasa; do tlc fallos/$f 12 || mal=1; done
exit $mal
