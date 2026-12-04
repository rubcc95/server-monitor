#!/usr/bin/env bash
# Genera una clave aleatoria de 32 bytes (64 caracteres hex) para ADMIN_TOKEN.
# Uso:
#   ./pass-generator.sh
#
# Solo escribe el token en stdout, sin saltos ni texto extra.

set -euo pipefail

BYTES=32

if command -v openssl >/dev/null 2>&1; then
	openssl rand -hex "$BYTES"
	exit 0
fi

if [ -r /dev/urandom ] && command -v od >/dev/null 2>&1; then
	od -An -tx1 -N "$BYTES" /dev/urandom | tr -d ' \n'
	echo
	exit 0
fi

echo "No se pudo generar la clave: falta openssl y /dev/urandom." >&2
exit 1
