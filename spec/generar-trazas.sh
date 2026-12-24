#!/usr/bin/env bash
# Vuelve a generar los recorridos que usan las pruebas de tests/modelo.
# Uso: TLA2TOOLS=ruta/tla2tools.jar spec/generar-trazas.sh
set -euo pipefail
cd "$(dirname "$0")"
jar="$(realpath "${TLA2TOOLS:?indica la ruta de tla2tools.jar}")"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
java -Djava.io.tmpdir="$tmp" -cp "$jar" tlc2.TLC -workers 1 -seed 20261224 -metadir "$tmp/estados" \
  -simulate file="$tmp/t",num=60 -depth 40 -config trazas.cfg Trazas.tla >"$tmp/salida" || { cat "$tmp/salida"; exit 1; }
# Un estado por línea; una línea vacía separa recorridos.
for i in $(seq 0 59); do
  sed -e 1d -e '/^=*$/d' "$tmp/t_0_$i" | tr -s ' \n' ' ' | sed 's/ *STATE_[0-9]* == */\n/g' | sed 1d
  echo; echo
done | gzip -9n > ../tests/modelo/trazas.txt.gz
