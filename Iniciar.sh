#!/bin/sh
# Linux: ./Iniciar.sh para abrir Perú de Agentes.
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo
  echo "  Necesitas Node.js 20 o superior. Descárgalo gratis en https://nodejs.org (versión LTS)."
  echo
  read -r _
  exit 1
fi
if ! node -e "process.exit(+process.versions.node.split('.')[0] < 20 ? 1 : 0)"; then
  echo "  Tu Node.js es muy antiguo. Instala la versión LTS desde https://nodejs.org"
  read -r _
  exit 1
fi
echo
echo "  Perú de Agentes se está abriendo en tu navegador."
echo "  Deja esta ventana abierta mientras lo usas. Para cerrarlo, cierra esta ventana."
echo
exec node servidor/index.js --abrir
