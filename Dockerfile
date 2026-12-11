# Perú de Agentes en Docker. Úsalo con vps/docker.sh (pone el HTTPS con Caddy y crea tu clave).
FROM node:22-alpine
WORKDIR /app
COPY . .
RUN addgroup -S -g 1001 pda && adduser -S -u 1001 -G pda pda && mkdir -p datos && chown -R pda:pda /app
USER pda
# Dentro del contenedor escucha en todas las interfaces: lo protege el modo VPS (clave + token), y solo Caddy lo expone.
ENV HOST=0.0.0.0 PUERTO=4321 MODO_VPS=1 ARCHIVO_ENV=/app/datos/.env ABRIR_NAVEGADOR=0
EXPOSE 4321
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:4321/salud >/dev/null || exit 1
CMD ["node", "servidor/index.js"]
