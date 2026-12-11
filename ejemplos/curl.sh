#!/bin/sh
# El evento más simple posible. Cambia los números por los que devuelve tu proveedor.
curl -s -X POST http://127.0.0.1:4321/evento \
  -H 'Content-Type: application/json' \
  -d '{"modelo":"claude-haiku-5-5","tokens_in":1200,"tokens_out":340,"latencia_ms":950,"tarea":"Resumir un correo"}'
echo
