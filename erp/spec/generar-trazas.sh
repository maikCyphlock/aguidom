#!/usr/bin/env bash
# Vuelve a generar los recorridos que repiten las pruebas en Rust (tests/spec.rs).
# Uso: TLA2TOOLS=ruta/tla2tools.jar erp/spec/generar-trazas.sh
set -euo pipefail
jar="$(realpath "${TLA2TOOLS:?indica la ruta de tla2tools.jar}")"
cd "$(dirname "$0")"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
java -Djava.io.tmpdir="$tmp" -cp "$jar" tlc2.TLC -workers 1 -seed 20261224 -metadir "$tmp/estados" \
  -simulate file="$tmp/t",num=80 -depth 45 -config trazas.cfg MC.tla >"$tmp/salida" || { cat "$tmp/salida"; exit 1; }
# Un estado por línea; una línea vacía separa recorridos.
for i in $(seq 0 79); do
  sed -e 1d -e '/^=*$/d' "$tmp/t_0_$i" | tr -s ' \n' ' ' | sed 's/ *STATE_[0-9]* == */\n/g' | sed 1d
  echo; echo
done | gzip -9n > ../tests/traces.txt.gz
