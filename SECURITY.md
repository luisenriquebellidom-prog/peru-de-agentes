# Seguridad

Perú de Agentes maneja llaves de API, que cuestan dinero si alguien las usa. Esto es lo que hace y lo que no hace con ellas y con tus datos. Todo se puede comprobar leyendo el código.

> **Importante:** esto describe lo que hace el código hoy, con pruebas automáticas. **No ha tenido una auditoría externa.** Si encuentras un fallo, avísame por un aviso privado de seguridad en GitHub (no en un Issue público) y lo corrijo.

## Dónde corre

Todo corre en tu computadora. No hay ningún servidor del proyecto en medio: el mapa habla con tus programas dentro de tu máquina y, cuando hace falta, directamente con el proveedor de IA.

## Tus llaves

| Caso | Qué pasa con la llave |
|---|---|
| Tus proyectos usan el intermediario | La llave viaja en cada llamada desde tu proyecto al proveedor. El mapa la reenvía tal cual y **no la guarda en ningún lado**. |
| Llaves que pones en «Conectar» | Se guardan en el archivo `.env` de tu computadora, que `.gitignore` excluye del repositorio. **Nunca se devuelven al navegador**, ni siquiera a la página del mapa. |
| Llave de administrador de Anthropic | Igual que las anteriores. Solo puede leer consumo: no puede gastar. |

## Qué datos guarda

En `datos/eventos.jsonl`, por cada llamada: modelo, proveedor, proyecto, tokens, latencia, si hubo error, coste y hora.

**No guarda tus mensajes ni las respuestas de la IA.** El intermediario los ve pasar en memoria para reenviarlos y leer los tokens, y los descarta. La única excepción son las tareas que escribes en el propio mapa: se guardan sus primeros 120 caracteres como título.

También guarda en `datos/`: tus límites (`limites.json`), las tarifas que aceptaste (`tarifas.json`), tu equipo de animales y tu lista de proyectos.

## Lo único que sale a internet (y solo si lo pides)

Abrir el mapa no hace ningún pedido externo. Hay dos excepciones, las dos opcionales:

- **Avisos al celular.** Si configuras ntfy o Telegram, cada alerta de límite manda su texto: montos, nombre del animal, modelo y proyecto. Nunca llaves ni el contenido de tus llamadas. ntfy.sh es un servicio público: quien conozca tu tema puede leer los avisos, por eso el mapa te propone uno largo y al azar. Puedes usar tu propio servidor ntfy con `AVISOS_NTFY_URL`. El token del bot de Telegram queda en tu `.env` y nunca aparece en los mensajes de error.
- **«Actualizar tarifas».** Solo cuando pulsas el botón: descarga un JSON de precios (por defecto, el de LiteLLM en GitHub). Se valida campo por campo (números entre 0 y 10 000, nombres de modelo simples, proveedores conocidos), tiene un tamaño máximo y **nunca se ejecuta**: son datos. Nada se aplica hasta que aceptas.

## Qué protege el diseño

Límite conocido: cualquier programa que ya corra en tu computadora puede hablar con `127.0.0.1`, igual que tu navegador. Si tu máquina ya tiene un programa malicioso, el mapa no lo detiene. Si compartes la computadora o abres el puerto a internet, pon `TOKEN_EVENTOS`.

- **Otra computadora de tu red:** el servidor escucha solo en `127.0.0.1` (tu propia máquina). El intermediario y la configuración rechazan llamadas que no vengan de ahí aunque cambies `HOST` (el intermediario solo las acepta si activas a propósito `PROXY_REMOTO=1`).
- **Otra página web abierta en tu navegador:** guardar llaves, dar tareas, borrar datos y cambiar límites exige JSON y que el pedido venga de la propia página del mapa. Una web ajena no puede hacerlo a escondidas.
- **Usar el mapa como proxy hacia cualquier sitio:** el intermediario solo reenvía a las direcciones oficiales de cada proveedor, que están fijas en `servidor/intermediario.js`.
- **Leer archivos fuera de `public/`**, como tu `.env`, pidiendo rutas como `/../.env`.
- **Escribir donde no debe:** «Conectar todos de una vez» solo modifica archivos `.env` que aparecieron en una búsqueda que tú hiciste. Agrega sus líneas dentro de un bloque marcado y deja comentadas las que reemplaza, así que «Desconectar» devuelve el archivo a como estaba. La búsqueda lee los nombres de las variables, pero nunca devuelve sus valores.

## Cómo comprobarlo tú

1. **Sin dependencias:** `package.json` no tiene paquetes de terceros. Todo el servidor son unos pocos archivos en `servidor/`.
2. **Pruebas:** `npm test` corre más de 90 pruebas, varias de ellas de seguridad (llaves que no se devuelven, origen, rutas prohibidas, proxy cerrado).
3. **Lee el lanzador:** `Iniciar.bat` y `Iniciar.command` son texto. Windows avisa que el archivo "no tiene firma digital": eso pasa con cualquier script descargado sin certificado de pago, no significa que sea peligroso. Ábrelo con el Bloc de notas antes de ejecutarlo. `Iniciar.bat` usa PowerShell **una sola vez y solo si aceptas** para crear el acceso directo del Escritorio; no descarga nada ni se conecta a internet.

## Lo que sí tienes que cuidar tú

- Pon un **límite de gasto en la consola de cada proveedor**. El mapa avisa y pausa a quien le pregunta, pero el freno real es el del proveedor.
- No compartas tu `.env` ni lo subas a ningún lado.
- Si cambias `HOST` para abrir el mapa a otras computadoras, pon `TOKEN_EVENTOS`.

## Reportar un problema de seguridad

Si encuentras una falla, no la publiques en un issue: escribe en privado al autor del repositorio desde su perfil de GitHub. Se responde y se corrige lo antes posible.

## La sonda (conexión sin tocar código)

Para conectar proyectos Node y Python sin cambiar su código, el mapa escribe solo estos archivos. Todos se pueden deshacer con «Quitar»:

- un bloque marcado `# >>> Perú de Agentes` en el `.npmrc` del proyecto (y en la raíz de su monorepo);
- un archivo `peru_de_agentes.pth` en el entorno virtual de Python del proyecto;
- un bloque marcado al principio del `bunfig.toml`, en proyectos con Bun;
- una copia de `sonda.mjs` y `sonda.py` en `~/.peru-de-agentes`, junto con `proyectos.json`, la lista de las carpetas que conectaste;
- solo si activas el modo «toda la computadora»: tu variable de usuario `NODE_OPTIONS` (en Windows) o un bloque marcado en tu perfil de shell (en macOS y Linux). Se apaga con el mismo botón, que deja la variable como estaba.

La sonda solo cambia el destino de las llamadas a las direcciones oficiales de las IA conocidas: las manda a `127.0.0.1`, es decir, a tu propia computadora. No lee ni guarda llaves, no toca ninguna otra llamada y no se conecta a internet por su cuenta. Si el mapa no responde, la llamada va directo a la IA. La sonda solo actúa en las carpetas que conectaste: en cualquier otro programa Node no hace nada. El código es corto y está en `sonda/`, para que cualquiera pueda revisarlo.

## En un VPS (modo VPS)

Si lo instalas en un servidor con `vps/instalar.sh` o Docker, el mapa queda en internet y cambia la protección: todo pide tu **clave de acceso** (sesión con cookie segura) o el **token** de tus proyectos, aunque el pedido llegue desde el mismo servidor. Hay límite de intentos de clave, HTTPS obligatorio con Caddy y solo responde a tu dominio. Detalle en [docs/vps.md](docs/vps.md#seguridad).
