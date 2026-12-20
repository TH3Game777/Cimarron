#!/bin/sh
set -u
marker=${MYTUBE_MARKER:-/music/.mytube-servidor}
app=${MYTUBE_APP:-/app/navidrome}
expected=${MYTUBE_EXPECTED:?Falta el valor del marcador de disponibilidad}
child=''
stopping=0

available() {
  [ -r "$marker" ] || return 1
  actual=$(tr -d '\r\n' < "$marker") || return 1
  [ "$actual" = "$expected" ]
}
stop_child() {
  if [ -n "$child" ]; then
    kill -TERM "$child" 2>/dev/null || true
    wait "$child" 2>/dev/null || true
    child=''
  fi
}
shutdown() { stopping=1; stop_child; exit 0; }
trap shutdown TERM INT

while [ "$stopping" -eq 0 ]; do
  if ! available; then
    echo 'MyTube no disponible: Navidrome espera sin escanear.'
    while ! available; do sleep 3 & wait $! || true; done
  fi
  echo 'MyTube disponible: iniciando Navidrome.'
  "$app" &
  child=$!
  while kill -0 "$child" 2>/dev/null; do
    if ! available; then
      echo 'MyTube dejo de estar disponible: deteniendo Navidrome.'
      stop_child
      break
    fi
    sleep 2 & wait $! || true
  done
  if [ -n "$child" ]; then
    wait "$child" 2>/dev/null || true
    child=''
    echo 'Navidrome termino; se reintentara si MyTube esta disponible.'
    sleep 3 & wait $! || true
  fi
done
