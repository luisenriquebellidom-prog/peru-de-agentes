# Perú de Agentes

🇬🇧 [Read in English](README.en.md) · 📖 [Guía rápida](docs/guia-rapida.md) · Observabilidad de agentes de IA: tokens, coste, latencia y errores en un mapa 3D.

Un mapa 3D del Perú para ver en qué gastas IA. **Cada animal es un modelo**: todos tus proyectos que usan Claude Sonnet suman en el lobo marino, los que usan Haiku en el pelícano, y en la ficha de cada animal ves cuánto puso cada proyecto. Además puedes darle tareas a un animal desde el mapa y llama de verdad a la IA con tus llaves. Ves de un vistazo quién trabaja, cuánto lleva gastado, quién falla y cuándo se pasa un límite.

[![Pruebas](https://github.com/luisenriquebellidom-prog/peru-de-agentes/actions/workflows/pruebas.yml/badge.svg)](https://github.com/luisenriquebellidom-prog/peru-de-agentes/actions/workflows/pruebas.yml)

Un proyecto de **Avasol Tech & AI**. Producto y desarrollo: **Luis Enrique Bellido Machahuay** ([LinkedIn](https://www.linkedin.com/in/luis-enrique-bellido-machahuay-632b0b34b)).

![Demo del mapa](docs/demo.gif)

**Pruébalo sin instalar nada:** [demo en el navegador](https://luisenriquebellidom-prog.github.io/peru-de-agentes/) (datos simulados).

![El mapa completo](docs/capturas/01-mapa-completo.png)

## Dos modos

| | Demo | Real |
|---|---|---|
| Qué ves | Agentes simulados con tareas, tokens y costes inventados | Tus llamadas reales a modelos de IA |
| Qué necesita | Nada: abre `public/index.html` | Node 20 o superior y `npm start` |
| Para qué sirve | Ver la idea en 10 segundos | Medir y controlar tu gasto |

El botón de la esquina superior derecha («Datos simulados» / «Datos reales · en vivo») cambia entre los dos.

## Abrirlo con doble clic

1. Instala [Node.js](https://nodejs.org) 20 o superior (la versión LTS), si no lo tienes.
2. Descarga este repositorio (botón **Code → Download ZIP**) y descomprímelo.
3. Doble clic en **`Iniciar.bat`** (Windows) o **`Iniciar.command`** (Mac). En Linux, `./Iniciar.sh`.

Se abre el mapa en su propia ventana, como un programa, si tienes Chrome o Edge (si no, en tu navegador de siempre; `ABRIR_COMO_APP=0` en el `.env` lo desactiva). Deja abierta la ventana negra mientras lo usas. La primera vez sale una guía de 4 pasos; la vuelves a ver con el botón **?** de arriba.

La primera vez en Windows te pregunta si quieres un **icono de Perú de Agentes en el Escritorio** (una «P» blanca en un cuadro rojo): escribe `S` y desde ahí lo abres con un doble clic sin buscar la carpeta. Si dijiste que no y cambias de idea, abre **`Crear icono en el Escritorio.bat`**. (Un archivo `.bat` no puede tener icono propio; el que sí lo tiene es el acceso directo.)

> Windows puede avisar que el archivo "no tiene firma digital". Pasa con cualquier script descargado que no tenga un certificado de pago; no significa que sea peligroso. `Iniciar.bat` es texto: ábrelo con el Bloc de notas y verás que revisa Node, arranca el servidor y, solo si tú aceptas la primera vez, crea un acceso directo en tu Escritorio. Más detalles en [SECURITY.md](SECURITY.md).

## Probarlo en un minuto (desde la terminal)

```bash
git clone https://github.com/luisenriquebellidom-prog/peru-de-agentes.git
cd peru-de-agentes
npm start
```

Abre http://127.0.0.1:4321 y, en otra terminal:

```bash
npm run simular
```

Verás llegar eventos de prueba y a los animales moverse. Esos eventos van marcados como `prueba`: nunca cuentan como datos medidos ni gastan el presupuesto de tus límites.

Cuando termines de probar, borra las pruebas antes de conectar tus agentes reales:

```bash
npm run limpiar            # borra solo los eventos de prueba
npm run limpiar -- --todo  # borra todo y empieza de cero
```

También puedes hacerlo desde el mapa, con los botones «Borrar pruebas» y «Borrar todo» de la sección Costes.

No hay `npm install`: el servidor no tiene dependencias.

**¿Tienes una llave pero ningún proyecto que la use?** Con el mapa abierto, corre `npm run probar -- groq` (o `mistral`, `openrouter`, `deepseek`, `xai`, `openai`, `ollama`). Hace una llamada real pasando por el mapa, igual que un proyecto conectado, y la ves aparecer como el proyecto `prueba-groq`.

### Conectar tus IA sin tocar archivos

En el mapa pulsa **«Conectar»**, arriba a la derecha. Para cada proveedor pegas tu llave, pulsas **Probar** (el mapa la verifica sin gastar y te muestra los modelos disponibles), eliges un modelo y pulsas **Guardar**. Queda activo al momento, sin reiniciar. Basta con un proveedor; con Ollama ni siquiera necesitas llave.

Por debajo, esto escribe tu `.env`. Si prefieres, puedes editarlo a mano: es el mismo archivo.

![Conectar](docs/capturas/12-conectar.png)


> **Sin tocar tu código.** En proyectos Node (con `package.json`) y Python con entorno virtual, el mapa conecta con una «sonda» que ve cualquier llamada a la IA, aunque la hagas con `fetch` a mano. Si cierras el mapa, tu proyecto sigue funcionando, pero esas llamadas no se cuentan: el mapa solo anota mientras está abierto. En los demás proyectos se usa una línea en el `.env`. Más detalle en [docs/decisiones.md](docs/decisiones.md#19-la-sonda-conectar-sin-tocar-código-en-node-y-en-python).

## Ver tus proyectos en vivo (recomendado)

### Todos de una vez

En el mapa, pulsa **«Conectar»** → **«Elegir carpeta…»** y elige la carpeta de un proyecto, o una que tenga varios (por ejemplo tu Escritorio). También puedes escribir la ruta y pulsar **Buscar**. Si un proyecto tiene varios `.env` (`.env`, `.env.local`, `.env.development`), los ves por separado y eliges cuáles; los de producción (`.env.production`) no se tocan nunca. El mapa encuentra los archivos `.env` que tienen llaves de IA, te muestra qué IAs usa cada proyecto y, al pulsar **«Conectar seleccionados»**, les agrega la línea él mismo. Después reinicias esos proyectos y listo.

- Todo lo que agrega queda en un bloque marcado `# >>> Perú de Agentes`. Si un proyecto ya tenía una dirección (por ejemplo, DeepSeek), queda comentada.
- **«Desconectar»**, o **«Quitar»** en tu lista de proyectos, deja el `.env` exactamente como estaba. Así, quien ya no quiera trackear un proyecto lo deja limpio con un clic.
- Solo toca archivos `.env` que encontró en esa búsqueda, y nunca muestra el valor de tus llaves.
- Gemini y las IAs que se configuran en el código no se pueden conectar desde el `.env`: el mapa te avisa cuáles hacer a mano.

### Uno por uno

Tu proyecto le habla al mapa en vez de al proveedor, y el mapa le pasa todo tal cual. Agrega **una línea al `.env` de tu proyecto**:

```bash
ANTHROPIC_BASE_URL=http://127.0.0.1:4321/anthropic/finkiva      # si usa Claude
OPENAI_BASE_URL=http://127.0.0.1:4321/openai/finkiva/v1         # si usa OpenAI o una API compatible
```

La palabra después del proveedor (`finkiva`) es el nombre del proyecto. En «Conectar» puedes **agregarlo a la lista**: aparece como *Esperando su primera llamada* y pasa a *Conectado*, con las IAs que usa, en cuanto hace su primera llamada. Los SDK oficiales de Anthropic y OpenAI leen esas variables solos, así que el código no se toca. El botón «Conectar» del mapa te arma la línea para copiar.

| IA | Dirección que usa tu proyecto |
|---|---|
| Claude | `ANTHROPIC_BASE_URL=http://127.0.0.1:4321/anthropic/<proyecto>` |
| OpenAI | `OPENAI_BASE_URL=http://127.0.0.1:4321/openai/<proyecto>/v1` |
| Gemini | En el código: `httpOptions: { baseUrl: 'http://127.0.0.1:4321/gemini/<proyecto>' }` |
| DeepSeek, Groq, Mistral, OpenRouter, xAI | `http://127.0.0.1:4321/<ia>/<proyecto>/v1`, donde hoy está la dirección oficial |
| Ollama (local) | `http://127.0.0.1:4321/ollama/<proyecto>/v1` en vez de `http://localhost:11434/v1` |

- **Al instante:** el animal se pone a trabajar apenas sale la llamada, y cuando termina se anotan los tokens **exactos** que trae la respuesta, su latencia y si falló.
- **Streaming incluido:** las respuestas que llegan por pedazos se pasan a tu proyecto pedazo a pedazo, sin hacerlo esperar.
- **Casi no agrega tiempo:** en pruebas locales, pasar por el mapa sumó menos de 1 ms por llamada.
- **Tu llave sigue en tu proyecto.** El mapa la reenvía y no la guarda.
- **Si el mapa está cerrado, tu proyecto no puede llamar a la IA.** Para volver a lo normal, borra la línea.
- Para OpenAI con streaming, el mapa le pide al proveedor que incluya el uso al final (`stream_options.include_usage`). Si no lo quieres, pon `PROXY_OPENAI_INCLUIR_USO=0` en el `.env` del mapa. Para una API compatible distinta de OpenAI, pon su dirección en `PROXY_OPENAI_URL`.
- Solo acepta llamadas de tu propia computadora.
- **Juntar llamadas en un trabajo:** manda el header `x-pda-flujo: landing KORA` en cada llamada del mismo trabajo y en Gastos verás el costo total. El mapa no lo reenvía al proveedor.

### Las tres formas de ver a tus agentes

| | En vivo (intermediario) | Consumo de Anthropic | Reportar eventos |
|---|---|---|---|
| Qué cambias en tu proyecto | Una línea de configuración | Nada (una llave por proyecto) | Unas líneas de código |
| Retraso | Ninguno | Unos minutos | Ninguno |
| Ve latencia y errores | Sí | No | Sí, si los mandas |
| Proveedores | Anthropic, OpenAI y compatibles, Gemini | Anthropic | Cualquiera |

Se pueden combinar: lo que pasa por el intermediario no se vuelve a contar cuando llega en el reporte de Anthropic.

## Ver el consumo de todos tus proyectos (Anthropic)

Tus proyectos no se tocan. El mapa le pregunta a Anthropic cada minuto cuántos tokens gastó cada modelo en cada llave:

```
              RuraPage   Finkiva   Detector
Sonnet          $1.20     $0.80       —      → Lobo marino: $2.00
Haiku             —       $0.30     $0.10    → Pelícano:    $0.40
Opus            $0.50       —         —      → Pingüino:    $0.50
```

1. En la consola de Anthropic, dale **a cada proyecto su propia llave de API** con el nombre del proyecto. Ese nombre es el que aparece en el mapa.
2. Crea una **llave de administrador** (empieza con `sk-ant-admin01-`), en la configuración de la organización. Las cuentas individuales primero tienen que crear una organización.
3. Ponla en tu `.env` como `ANTHROPIC_ADMIN_KEY` y corre `npm start`.

La primera lectura trae el consumo de hoy. Después, cada minuto, solo lo nuevo. Anthropic tarda unos minutos en informar el consumo, así que no es instantáneo.

- **Qué animal es cada modelo** se define en `modelos` dentro de [`config/agentes.json`](config/agentes.json). Un modelo sin regla va siempre al mismo animal de la región de su proveedor.
- **No se cuenta dos veces:** si Anthropic corrige un minuto, solo se suma la diferencia; y las tareas que das desde el mapa no se vuelven a sumar cuando llegan en el reporte.
- **La llave de administrador solo lee.** No puede gastar ni se manda al navegador.
- Si además reportas eventos de Claude desde tus proyectos con `POST /evento`, se contarían dos veces: usa una cosa o la otra. Con `USO_ANTHROPIC_EXCLUIR` puedes dejar fuera llaves concretas.
- Por ahora esta conexión es solo para Anthropic. Para OpenAI y Gemini usa las otras formas de conectar.

## Darle tareas desde el mapa

No necesitas otro proyecto. Pon al menos una llave y su modelo en tu `.env`:

```bash
cp .env.example .env
# por ejemplo:
# GEMINI_API_KEY=tu-llave
# GEMINI_MODELO=el-modelo-que-uses
npm start
```

Cada animal trabaja con su propio modelo: dale una tarea al **Pingüino** y usa Opus, al **Lobo marino** y usa Sonnet, al **Pelícano** y usa Haiku. Para Claude basta la llave: el mapa elige la versión más nueva de cada modelo, o la misma que ya usan tus proyectos. Para las demás IAs eliges un modelo por defecto.

Abre el mapa, haz clic en un animal y pulsa **«Darle una tarea»**. Escribe lo que quieras, y el animal llama a la IA, se pone a trabajar en el mapa y te muestra la respuesta con sus tokens, su coste y cuánto tardó.

- Cada región prefiere su proveedor: la costa usa Claude, la sierra OpenAI y la selva Gemini. Si el de su región no tiene llave, el animal usa otro que sí la tenga y te lo dice.
- Antes de llamar, revisa los límites: un animal en pausa no gasta.
- Un animal hace una tarea a la vez.
- Cada tarea tiene un máximo de tokens de salida (`MAX_TOKENS_SALIDA`, 1500 por defecto) para que ninguna salga cara.
- Con `USAR_OLLAMA=1` y Ollama instalado, todo es local y gratis.
- La respuesta tiene un botón para **copiarla**.
- **Mandar a otro animal:** debajo de la respuesta eliges otro animal y pulsas «Mandar a otro animal». Se abre su ficha con tu instrucción lista («Mejora este trabajo…») y el trabajo anterior adjunto, hasta 100 mil caracteres. Así encadenas a mano: uno hace la página, otro más potente la mejora. Es manual: tú decides cada paso. Los pasos quedan unidos en un mismo **trabajo**: debajo de cada respuesta ves cuánto lleva el trabajo completo («🔗 Este trabajo completo lleva $0.09 en 2 pasos»), y en Gastos aparece la sección **Por trabajo completo**.
- **Pedir archivos:** marca la casilla antes de enviar y el animal responde con archivos (por ejemplo `index.html`, `estilos.css`). Aparece **«Descargar ZIP»** y bajas todo junto. El ZIP se arma en tu navegador y los nombres se limpian para que ningún archivo quede fuera de su carpeta al descomprimir. Estas tareas tienen más espacio de salida (`MAX_TOKENS_ARCHIVOS`, 16000 por defecto) y más tiempo (`TIMEOUT_ARCHIVOS_S`, 300 s; una tarea normal espera `TIMEOUT_TAREA_S`, 60 s). Una web completa puede tardar 1 a 3 minutos. Si la respuesta se corta por el máximo, el mapa te avisa que el último archivo puede estar incompleto. El ZIP se guarda en la carpeta Descargas de tu navegador.

## Conectar tus propios programas

Tu agente manda un evento después de cada llamada a un modelo:

```bash
curl -X POST http://127.0.0.1:4321/evento \
  -H 'Content-Type: application/json' \
  -d '{"modelo":"claude-haiku-5-5","tokens_in":1200,"tokens_out":340,"latencia_ms":950,"tarea":"Resumir un correo"}'
```

| Campo | Obligatorio | Qué es |
|---|---|---|
| `modelo` | sí | Nombre del modelo. De ahí se deduce el proveedor y la tarifa. |
| `tokens_in`, `tokens_out` | sí | Los que devolvió la API en `usage`. |
| `latencia_ms` | no | Cuánto tardó la llamada. |
| `error` | no | `true` si la llamada falló. |
| `agente` | no | Qué animal la representa. Si no lo pones, se elige por turnos dentro de la región del proveedor. |
| `tarea` | no | Texto corto que se ve en el mapa. |
| `fuente` | no | `api` (por defecto), `estimado`, `equivalente` o `manual`. Ver abajo. |
| `coste_usd` | no | Si tu proveedor te da el coste exacto (OpenRouter lo hace), mándalo y se usa en vez de la tarifa. |
| `flujo` | no | Una marca (hasta 60 letras, números, espacios, `_ . : -`) para juntar varias llamadas en **un mismo trabajo**. Por ejemplo, `landing KORA`. En Gastos ves cuánto costó el trabajo completo. |
| `proveedor`, `confianza`, `ts`, `prueba` | no | Para casos especiales. |

Un campo mal escrito se rechaza con un mensaje claro, en lugar de ignorarse en silencio.

En [`ejemplos/`](ejemplos) hay envoltorios listos para copiar. Preguntan si hay permiso, hacen la llamada, miden y reportan. Si el mapa está apagado, tu agente sigue funcionando igual.

| Archivo | Para |
|---|---|
| `anthropic.mjs` | Claude |
| `compatible-openai.mjs` | OpenAI y cualquier API compatible: DeepSeek, Mistral, Groq, OpenRouter, xAI. Con `OLLAMA=1`, tu modelo local gratis. |
| `gemini.mjs` | Gemini |
| `reportar.mjs` | La función `conReporte()` para usar dentro de tu propio código |
| `reportar.py` | Lo mismo desde Python, sin librerías |
| `curl.sh` | El evento más simple |

```bash
cp .env.example .env     # pon tu llave y tu modelo
node --env-file=.env ejemplos/anthropic.mjs "Explícame qué es un token en una línea"
```

## Qué tan exacto es cada número

Cada coste lleva una etiqueta, y el panel nunca mezcla lo medido con lo aproximado en un solo número.

| Fuente | Cuándo usarla | Cuenta como |
|---|---|---|
| `api` | Tokens que devolvió la API en la respuesta | **Medido**, si la tarifa del modelo está verificada |
| `estimado` | Tienes el texto pero no los tokens | Aproximado |
| `equivalente` | Suscripciones con precio plano (Claude Pro, ChatGPT Plus, v0, Cursor): lo que *costaría* por API | Aproximado |
| `manual` | Copiaste un número de tu consola | Aproximado |

**Los tokens** salen de la respuesta real de la IA: no se estiman. **El costo** es tokens × tarifa, así que es tan bueno como la tarifa.

Las tarifas viven en [`config/tarifas.json`](config/tarifas.json), copiadas de las páginas oficiales de Anthropic, OpenAI y Google (la fecha está en `"actualizado"`). Incluyen el precio de caché de cada modelo y los tramos de prompt largo (por ejemplo, Haiku 5.5 cobra más si el prompt pasa de 100 000 tokens). Un modelo que no está en la lista usa una regla de respaldo y su costo sale como **aproximado**; uno sin ninguna regla cuenta $0 y el mapa te lo avisa.

- **Cada gasto se queda con el precio de su día.** El costo se guarda junto con la llamada. Si mañana cambia una tarifa, lo de ayer no cambia: solo lo nuevo.
- **«Actualizar tarifas»** (en la sección de gastos del mapa) descarga una lista de precios que mantiene la comunidad ([LiteLLM](https://github.com/BerriAI/litellm)), te muestra cómo cambia el precio de *tus* modelos y aplica solo si aceptas. Un precio nuevo se guarda con fecha (`"desde"`), así no reescribe el pasado. Las llamadas que no tenían precio se completan. Lo que agregas se guarda aparte en `datos/tarifas.json`: al bajar una versión nueva del mapa no lo pierdes. Es lo único del mapa que sale a internet, y solo cuando lo pulsas. Para usar otra lista, pon su dirección en `TARIFAS_URL` del `.env`.
- **Lo que el mapa no sabe:** créditos, descuentos negociados, Batch o el modo rápido. Si tienes alguno, tu factura será menor o distinta.

## Gasto mensual, límites y avisos al celular

En modo real, debajo de los costos está la sección **Gasto mensual y límites**:

- **Gasto por mes**: total, barras por día y desglose por animal, proyecto y modelo. Lo de cada día se suma; nada se borra salvo que pulses «Borrar todo».
- **Tus límites**: pones un tope (por ejemplo $2 por día o $20 por mes) para todo tu gasto, un animal o un proyecto. Te avisa al 50%, 80% y 100%, **diciendo quién lo gastó**: «Lo que más gastó: Zorro (claude-sonnet-5-5) en NveritAI». En cada aviso eliges:
  - **Subir** el límite (un dólar más si es chico, o una cuarta parte).
  - **Posponer 1 hora**: no te avisa durante una hora; si al volver sigues pasado, te recuerda.
  - **Ignorar hoy**: nada hasta la medianoche.
- **Avisos al celular** (Conectar → Avisos al celular): por [ntfy](https://ntfy.sh) (instalas la app y te suscribes a un tema secreto), Telegram (con tu propio bot; el mapa detecta tu chat id solo), Discord o Slack (con un webhook de tu canal). Cada canal trae sus pasos en el mapa. Es opcional y solo se manda el texto del aviso.

  Qué te puede avisar, cada cosa con su interruptor:

  | Aviso | Por defecto |
  |---|---|
  | Límites al 50 %, 80 % y 100 % | Prendido |
  | Errores seguidos de un animal (a los 3 y a los 10) y cuando se recupera | Prendido |
  | Tarea terminada (con un extracto de la respuesta si quieres) | Apagado |
  | Resumen del día: gasto, llamadas, errores y quién gastó más (`AVISOS_RESUMEN_HORA`, 21 h por defecto) | Apagado |

Los límites se guardan en `datos/limites.json`. Los de la primera vez salen de [`config/limites.json`](config/limites.json), donde también puedes poner topes por tokens, por región o por proveedor:

```json
{ "id": "diario-total", "ambito": "total", "medida": "usd", "periodo": "dia",
  "tope": 2, "umbrales": [0.5, 0.8, 1], "pausar": false }
```

Con `"pausar": true`, al llegar al 100% las tareas que mandas desde el mapa se detienen, `GET /permiso` responde `permitido: false` y los envoltorios de `ejemplos/` dejan de llamar al modelo.

> **El mapa es la alarma, no el freno.** Solo puede detener a los agentes que le preguntan antes de llamar. El límite que corta de verdad es el de la consola de tu proveedor (Anthropic, OpenAI y Google lo tienen). Configúralo primero.

## Tenerlo prendido 24/7 en tu propio VPS (experimental)

> **Experimental:** el instalador tiene pruebas automáticas, pero todavía no se ha probado en un VPS real. Si lo usas, cuéntanos cómo te fue en un issue.

Si quieres que el mapa siga contando aunque apagues tu computadora, ponlo en **tu propio VPS** (Hostinger VPS, DigitalOcean, Hetzner, Contabo…). Lo pagas tú y tus llaves se quedan en tu servidor: el proyecto no tiene un servidor central. En el VPS, por SSH:

```bash
git clone https://github.com/luisenriquebellidom-prog/peru-de-agentes.git
cd peru-de-agentes
sudo bash vps/instalar.sh
```

Instala todo, pone HTTPS gratis, te crea una clave de acceso y lo deja prendido siempre. Si no tienes dominio, usa uno gratis con la IP del VPS. También hay versión con Docker (`bash vps/docker.sh`). Guía completa: [docs/vps.md](docs/vps.md). Sirve un VPS de verdad (con acceso SSH). Los hostings sin servidor propio, como los de páginas web o de bots administrados, no sirven.

Sin VPS, el mapa cuenta mientras esté abierto en tu computadora: ábrelo con `Iniciar` antes de usar tus proyectos.

## Comparar con tu factura

El mapa calcula el costo de cada llamada con tarifas con fecha. Para saber qué tan cerca está de lo que de verdad te cobran, abre **Gastos → Comparar con tu factura**: eliges el proveedor y el período (hoy, ayer, 7 días, este mes, el mes pasado), escribes lo que te marca el panel del proveedor y el mapa te muestra el suyo al lado, con la diferencia en dólares y en %. Guarda cada comparación y, con varias, te dice cuánto se desvía en promedio. Es solo una resta y una división: no usa IA, no llama a nadie y no cambia tus costos.

Lo que el mapa no puede ver, y por eso puede haber diferencia aunque el cálculo sea perfecto: cuota gratis o créditos, herramientas con cobro aparte (búsqueda web), otros programas con la misma llave y precios que el proveedor cambió y aún no están en `config/tarifas.json`.

## API del servidor

| Ruta | Qué hace |
|---|---|
| `POST /evento` | Registra una llamada. Responde el coste, las alertas nuevas y si el agente sigue con permiso. |
| `GET /flujo` | Eventos y alertas en vivo (Server-Sent Events). Es lo que usa el mapa. |
| `GET /resumen` | Totales: medido y aproximado, por agente, por proveedor y uso de cada límite. |
| `GET /permiso?agente=zorro` | ¿Puede trabajar ahora? |
| `GET /limites`, `PUT /limites` | Leer o reemplazar los límites sin reiniciar. |
| `POST /limites/accion` | `{id, accion}`: `subir` (con `tope`), `posponer` (con `minutos`) o `ignorar`. |
| `GET /gastos` | Gasto por mes, con detalle por día, animal, proyecto, modelo y trabajo completo. |
| `GET /flujos` | Los trabajos de 2 o más pasos: costo total, tokens, animales que participaron y cuándo. |
| `GET /tarifas` | Fecha de las tarifas y modelos sin precio o con precio aproximado. |
| `POST /tarifas/buscar`, `POST /tarifas/aplicar` | Trae una lista de precios, muestra qué cambia y la aplica si aceptas. |
| `GET /avisos`, `POST /avisos/probar` | Canales del celular configurados, qué avisos están prendidos y mensaje de prueba. |
| `POST /avisos/telegram-chat` | Busca el chat id de tu bot de Telegram. Solo desde tu propia computadora. |
| `GET /exportar?formato=csv` | Historial para Excel o Power BI (también `json`). |
| `POST /borrar` | Borra todo, o solo las pruebas con `{"solo_prueba": true}`. |
| `*  /anthropic/…`, `/openai/…`, `/gemini/…` | Intermediario en vivo. |
| `POST /tarea` | `{agente, texto, archivos?}`: el animal llama a la IA y devuelve la respuesta. Con `archivos: true` responde en archivos. |
| `GET /config`, `POST /config` | Qué llaves hay (sin mostrarlas) y guardarlas en el `.env`. Solo desde tu propia computadora. |
| `POST /config/probar` | Prueba una llave y lista sus modelos, sin gastar. |
| `GET /conexiones` | Estado de la conexión con Anthropic: última lectura, errores, proyectos encontrados. |
| `GET /proyectos`, `POST /proyectos` | Tu lista de proyectos con su estado (esperando o conectado) y sus modelos. |
| `GET /plan-tarea?agente=` | Con qué IA y qué modelo trabajaría ese animal. |
| `GET /proveedores` | Qué proveedores tienen llave y modelo en el `.env`, sin mostrar las llaves. |
| `GET /salud` | Estado del servidor. |

## Cómo fluye un evento

```mermaid
flowchart LR
  A["Tu agente"] -->|"paso 1: ¿hay permiso?"| S["Servidor local"]
  A -->|"paso 2: llamada"| P["Claude, GPT, Gemini u Ollama"]
  P -->|"tokens en usage"| A
  A -->|"paso 3: POST /evento"| S
  S --> V["Validar"]
  V --> C["Calcular coste (config/tarifas.json)"]
  C --> L["Revisar límites (config/limites.json)"]
  L -->|"/flujo"| M["Mapa 3D"]
  S -.->|"opcional"| D[("datos/eventos.jsonl")]
```

## Seguridad

El resumen está aquí; el detalle de qué guarda, qué no y cómo comprobarlo está en [SECURITY.md](SECURITY.md).


- **Tus llaves no salen de tu computadora.** Viven en tu `.env`, que no se sube al repositorio. El servidor las lee para las tareas que das desde el mapa y las usa solo para llamar al proveedor: nunca se mandan al navegador ni aparecen en `/proveedores`. Los eventos que mandan tus otros programas no llevan llaves, solo tokens y tiempos.
- El servidor escucha solo en `127.0.0.1`. Si lo abres a tu red, pon `TOKEN_EVENTOS` y cada evento tendrá que traer `Authorization: Bearer <token>`.
- El cuerpo de cada evento está limitado a 32 KB y cada campo se valida.
- Guardar llaves, dar tareas y borrar datos solo se acepta desde la propia página del mapa: otra web abierta en tu navegador no puede hacerlo a escondidas (se exige JSON, se revisa el origen y la dirección). Las llaves nunca se devuelven al navegador, ni siquiera a la página del mapa.
- La configuración desde el mapa solo funciona desde la misma computadora donde corre el servidor.
- Los eventos se guardan en `datos/eventos.jsonl` (ignorado por git) para no perderlos al reiniciar. Con `GUARDAR_EVENTOS=0` no se guarda nada.

## Estructura

```
public/index.html     el mapa (Three.js r128, sin build)
servidor/
  index.js            HTTP: rutas, flujo en vivo, archivos estáticos
  sistema.js          el núcleo: asigna animal, calcula coste, revisa límites
  eventos.js          validación de eventos
  costes.js           cálculo de coste
  proveedores.js      llamadas reales a Claude, OpenAI, Gemini y Ollama
  anthropic-uso.js    lectura del consumo por modelo y proyecto desde Anthropic
  configuracion.js    guardar y probar llaves desde el mapa
  intermediario.js    reenvía las llamadas de tus proyectos y anota su uso al instante
  escaner.js          busca proyectos con IA y les agrega o quita la línea del intermediario
  alertas.js          límites, umbrales y permisos
  avisos.js           avisos por ntfy, Telegram, Discord y Slack
  novedades.js        errores seguidos, tareas terminadas y resumen del día
Iniciar.bat / .command / .sh   abrir con doble clic
Crear icono en el Escritorio.bat   acceso directo con icono (Windows)
config/               agentes, tarifas y límites (se editan sin tocar código)
ejemplos/             envoltorios para Claude, OpenAI-compatibles, Gemini, Python
scripts/              revisión de seguridad antes de publicar
vps/                  instalador para tu propio VPS (experimental)
test/                 pruebas (node --test)
docs/decisiones.md    por qué está hecho así
```

## Pruebas

```bash
npm test
```

Cubren validación, cálculo de coste, umbrales y periodos de los límites, el reparto de agentes, el CSV y las rutas HTTP (incluido el token, el límite de tamaño y que no se pueda leer fuera de `public/`), los avisos, el ZIP y el instalador del VPS. Corren en cada push con GitHub Actions.

Lo que las pruebas no pueden hacer por ti: mandar un aviso real a tu Telegram, Discord o Slack, ni instalar en un VPS de verdad. Para eso usa **«Probar»** en cada canal.

### Antes de subir tu copia a GitHub

```bash
npm run revisar                  # lo que se subiría
npm run revisar -- --historial   # también los commits viejos
```

Busca llaves (Anthropic, OpenAI, Groq, Gemini, xAI, OpenRouter), tokens de Telegram y GitHub, webhooks de Discord y Slack, archivos `.env` y la carpeta `datos/`. Nunca imprime una llave entera. También te avisa si tus commits llevan tu correo personal o si `Iniciar.sh` perdió el permiso de ejecución. Si encuentra algo, termina con error. GitHub Actions lo corre en cada push.

## Controles del mapa

| Acción | Cómo |
|---|---|
| Moverse | Arrastrar, o W A S D |
| Acercar y alejar | Rueda del mouse, o + y − |
| Girar | Clic derecho o Shift + arrastrar, o Q y E |
| Ver un agente | Clic sobre el animal o en su tarjeta |
| Cerrar la ficha | Escape |

## Lo que viene

- **Hecho:** modo VPS (experimental), comparar con tu factura, avisos por cuatro canales, tareas con archivos y ZIP, pasar el trabajo de un animal a otro y costo por trabajo completo.
- **Versión 2: equipos y orquesta.** Equipos recomendados (equilibrado, potente, económico o arma el tuyo) y un organizador que reparte el trabajo con reglas primero, sin gastar en IA para decidir. Hoy los equipos y el cóndor repartiendo tareas existen solo en la demo. La versión real necesita antes límites sólidos, porque agentes llamándose entre sí pueden entrar en un bucle que gasta sin parar.
- **Vista para el celular.**
- Coste **confirmado** al día siguiente, desde las APIs de uso de cada proveedor.

## Contribuir

Las contribuciones son bienvenidas: reportar errores, proponer ideas, mejorar la documentación, agregar proveedores o corregir tarifas. Mira [CONTRIBUTING.md](CONTRIBUTING.md).

## Licencia

[PolyForm Shield 1.0.0](LICENSE). Proyecto de **Avasol Tech & AI**. El código es público: gratis para usar, estudiar y modificar, incluso en tu negocio. Lo único que no puedes es **vender o ofrecer un producto que compita con Perú de Agentes**.

| Sí puedes | No puedes |
|---|---|
| Usarlo para medir el gasto de IA de tu empresa o de tus propios proyectos | Venderlo, con otro nombre o con cambios, como una alternativa a Perú de Agentes |
| Modificarlo, probar ideas y mandar mejoras (pull requests) | Ofrecerlo como servicio hospedado a otros a cambio de dinero |
| Compartirlo con la licencia y el aviso de derechos | Quitar el aviso de derechos o la licencia |
| Usarlo en clases, tesis o investigación | Regalarlo como parte de un producto que lo reemplaza |

Si tu caso no está claro (por ejemplo, instalarlo para clientes como servicio), abre un *issue* y lo hablamos antes. Es una **licencia de código visible, no «open source»** según la OSI. El texto de [LICENSE](LICENSE) es el que manda; esta tabla es solo una guía. Si quieres usarlo para algo que la licencia no permite, se puede acordar una licencia aparte con Avasol Tech & AI.
