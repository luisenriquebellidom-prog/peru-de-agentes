# Decisiones

Por qué el proyecto está hecho así. Cada decisión tiene una alternativa que descarté y la razón.

## 1. Cada persona corre su propio servidor

**Descartado:** un servicio en la nube donde la gente pegue sus llaves.

Guardar llaves de otros es la parte más riesgosa de cualquier herramienta de IA, y para un proyecto abierto no tiene sentido asumir ese riesgo. Con un servidor local, las llaves nunca salen de la computadora de quien lo usa, yo no pago servidores, y cualquiera puede revisar el código antes de confiar en él.

## 2. El servidor recibe tokens, no hace las llamadas

**Descartado:** un proxy que llame a los proveedores por ti.

Un proxy obliga a darle las llaves, y cada proveedor nuevo exige cambiar el servidor. Recibir eventos ya medidos funciona con cualquier proveedor, presente o futuro, y con agentes escritos en cualquier lenguaje. Los envoltorios de `ejemplos/` cubren el caso de quien sí quiere que algo mida por él.

## 3. Nunca un número que parezca más seguro de lo que es

**Descartado:** un solo total de gasto.

Hay costes medidos (tokens de la API con una tarifa verificada) y costes aproximados (estimados, manuales, equivalentes de suscripciones, tarifas de ejemplo). Sumarlos en un solo número sin decirlo engaña. Por eso cada evento lleva `fuente` y `confianza`, y el panel siempre muestra las dos partes por separado. Las tarifas que vienen en el repositorio son ejemplos marcados `verificado: false`, así que de fábrica nada cuenta como medido: lo tiene que confirmar quien lo usa.

## 4. Los precios viven en un archivo, no en el código

Los proveedores cambian precios seguido. Si estuvieran en el código, cada cambio sería un commit y un riesgo de quedar desactualizado sin que nadie lo note. En `config/tarifas.json` se editan en un minuto, y cada entrada dice si alguien la verificó.

## 5. Las alertas no usan IA

Los límites son sumas y comparaciones contra un número. Así deben ser: una alarma de gasto tiene que funcionar justo cuando los proveedores fallan, y tiene que poder explicarse línea por línea. Es el principio que seguimos en Avasol: el núcleo funciona sin IA; la IA es una capa encima.

## 6. El mapa avisa, la consola del proveedor frena

El servidor puede marcar a un agente como pausado, pero solo se detiene quien pregunta a `/permiso` antes de llamar. Prometer más sería falso. El README lo dice antes de que alguien dependa de ello: el límite que corta de verdad es el de la consola del proveedor.

## 7. Sin dependencias

El servidor usa solo lo que trae Node: `http`, `fs`, `crypto` y `node:test`. Clonar y correr no pide `npm install`, no hay paquetes que auditar y nada se rompe cuando una librería cambia. Si el proyecto crece (base de datos, cuentas de usuario), esto se revisa.

## 8. Rechazar campos desconocidos

**Descartado:** ignorar en silencio lo que no se reconoce.

Si alguien manda `tokns_out` en vez de `tokens_out`, ignorar el campo haría que el evento cuente 0 tokens de salida y nadie se enteraría. Es mejor un error claro en el primer intento.

## 9. Un aviso por límite, no tres

Si una llamada grande cruza el 50%, el 80% y el 100% de golpe, se avisa solo el 100%. Tres avisos seguidos del mismo límite son ruido, y el ruido hace que la gente deje de leer las alertas.

## 10. La orquesta de agentes espera a la versión 2

Agentes que se llaman entre sí son la parte más interesante, y también la más peligrosa: un bucle puede gastar sin parar. Primero tienen que existir los límites, las alertas y las pruebas que hay hoy. Los equipos de la demo muestran la idea sin ese riesgo.

## 11. Las pruebas no se mezclan con lo real

**Descartado:** tratar igual los eventos del simulador y los reales.

Al principio los eventos de `npm run simular` se guardaban junto a los reales: al pasar a datos reales el contador ya venía lleno, y esas pruebas podían llegar a pausar agentes reales por un límite. Ahora los eventos con `prueba: true` no cuentan para ningún límite, y se pueden borrar sin tocar los reales.

## 12. El mapa también puede trabajar solo

**Antes:** el servidor solo recibía eventos; para ver algo real hacía falta otro programa que reportara.

Eso hacía que el proyecto no se pudiera probar por sí mismo. Ahora, desde la ficha de un animal, le das una tarea y el servidor llama al proveedor con las llaves del `.env`. Esto matiza la decisión 2: el servidor sí usa llaves, pero solo las tuyas, en tu computadora, y nunca las manda al navegador. Recibir eventos de otros programas sigue funcionando igual.

Siguiendo el régimen de Avasol, la IA es la capa de arriba y no el núcleo: si el proveedor falla, el error queda registrado, el animal se pone en rojo y el mapa, los costes y los límites siguen funcionando. Si el proveedor de una región no está configurado, se usa otro: los proveedores se pueden sustituir.

## 13. Cada animal es un modelo, no un proyecto

**Descartado:** un animal por proyecto.

Lo que cuesta y lo que se compara entre sí son los modelos: Sonnet cuesta distinto que Haiku, y varios proyectos usan el mismo. Por eso cada animal representa un modelo, el gasto de todos los proyectos que lo usan se suma en él, y el proyecto queda como desglose dentro de su ficha. Así el mapa responde a la vez "¿qué modelo me sale más caro?" y "¿qué proyecto lo está usando?".

## 14. Leer el consumo de Anthropic en vez de pedir que cada proyecto reporte

Poner la misma llave en el mapa no le deja ver lo que gastan otros proyectos: una llave sirve para hacer llamadas, no para mirar las de otros. Quien sabe todo es Anthropic, así que el mapa le pregunta con una llave de administrador que solo puede leer. Cada proyecto con su propia llave se convierte en un desglose sin tocar su código.

El costo de esta decisión es la demora: Anthropic tarda unos minutos en informar, así que no es en vivo. Para lo que sí tiene que ser en vivo siguen existiendo las tareas desde el mapa y los eventos. La lectura es determinista y se protege contra contar dos veces: guarda lo ya importado de cada minuto, modelo y llave, y descuenta las tareas que el propio mapa ya registró.

## 15. Conectar desde el mapa, no editando archivos

**Antes:** había que abrir el `.env`, saber el nombre exacto de cada modelo y reiniciar el servidor.

Esa era la parte donde la gente se traba. Ahora el botón «Conectar» prueba la llave pidiendo la lista de modelos (gratis), deja elegir de esa lista y guarda en el mismo `.env`, aplicándolo sin reiniciar. El archivo sigue siendo la única fuente: quien prefiera editarlo a mano, puede.

Como estas rutas guardan llaves y pueden gastar dinero, se protegen contra otras páginas web abiertas en el mismo navegador: exigen JSON (un formulario ajeno no lo puede mandar sin permiso del servidor), revisan el origen y la dirección, y solo aceptan pedidos de la misma computadora. Las llaves nunca vuelven al navegador.

## 16. Un intermediario para ver en vivo y con precisión

**Descartado:** depender solo de la API de uso (minutos de retraso) o de que cada proyecto reporte (hay que tocar su código).

El intermediario es la única forma de tener las dos cosas: cero retraso y cero cambios de código. Los SDK oficiales ya permiten cambiar la dirección base por una variable de entorno, así que basta con una línea de configuración. Los tokens salen de la propia respuesta del proveedor, así que son exactos.

Lo que se cuidó:

- **No ser un cuello de botella.** La respuesta se pasa al proyecto pedazo a pedazo mientras llega; el uso se lee en paralelo. Medido en local: menos de 1 ms extra por llamada, y 200 llamadas simultáneas sin problema.
- **No inventar.** Si una respuesta no trae uso, no se anota nada. La caché de OpenAI y Gemini se cobra como entrada normal, porque su descuento es distinto al de Anthropic: así el coste nunca sale por debajo de lo real.
- **No contar dos veces** con la API de uso de Anthropic: lo que pasó por el intermediario queda en un saldo por llave y modelo, y se descuenta cuando llega en el reporte.
- **La llave no se guarda** y el intermediario solo atiende a la propia computadora.
- **El costo:** si el mapa está cerrado, el proyecto no puede llamar a la IA. Se dice claro en el README y en el mapa.

## 17. Tu equipo: solo los animales que usas, cada uno con su modelo exacto

Con datos reales, el mapa ya no muestra los 10 animales. Cuando un proyecto usa un modelo nuevo, entra un animal libre (primero el de la regla de `config/agentes.json` y, si está ocupado, uno de la región de su proveedor) y se queda con **ese modelo exacto**: "Claude Haiku 4.5", no "Claude". También puedes agregar un animal a mano, cambiarle el modelo o quitarlo. Todo esto se guarda en `datos/equipo.json`, en tu computadora.

- Si escribes un modelo sin versión, como `claude-sonnet`, cubre cualquier Sonnet. Para las tareas que das desde el mapa usa el último que viste o, si no hay ninguno, el más nuevo.
- Quitar un animal **no** borra su gasto: sigue sumando en Costes. Si un proyecto vuelve a usar ese modelo, el animal vuelve a aparecer, porque el mapa no esconde llamadas que sí ocurrieron.
- «Borrar todo» también se lleva los animales que entraron solos. Los que agregaste tú se quedan.
- La demo sigue con todos los animales (desde la v1.6 son 16).

## 18. Qué IA usa un proyecto se decide mirando su código

Que un `.env` tenga una llave no significa que el proyecto la use. Por eso, al buscar proyectos, el mapa revisa su código (imports de `@anthropic-ai/sdk`, `openai` y `@google/genai`, y nombres de modelos como `claude-sonnet-4-5` o `gpt-4o-mini`) y conecta solo las IA que de verdad se usan. Una llave sin uso se deja tal cual, y se avisa.

Si el código no da pistas, se decide por las llaves, como antes. La revisión nunca lee los `.env` ni los valores de las llaves, se salta `node_modules` y similares, y tiene un límite de archivos para no tardar.

## 19. La sonda: conectar sin tocar código, en Node y en Python

La línea `*_BASE_URL` del `.env` solo funciona si el proyecto usa una librería oficial. Muchos proyectos llaman a la IA con un `fetch` hecho a mano (por ejemplo, NveritAI tiene `'https://api.anthropic.com/v1/messages'` escrito en su código). Pedirle a la gente que cambie su código para probar el mapa no funciona.

La solución es una **sonda** que se carga antes que el código del proyecto, sin modificarlo:

| Proyecto | Cómo entra la sonda | Qué ve |
|---|---|---|
| Node (tiene `package.json`) | Una línea `node-options=--import=…/sonda.mjs` en `.npmrc` (en el paquete y en la raíz del monorepo) | `fetch`, `http`/`https`: SDK oficiales, AI SDK de Vercel, axios, node-fetch, fetch hecho a mano |
| Python con entorno virtual (`.venv`, `venv` o `env`) | Un archivo `peru_de_agentes.pth` en su `site-packages` | httpx, requests, aiohttp, urllib (y los SDK oficiales, que usan httpx) |
| Lo demás (Go, PHP, Python sin entorno virtual…) | La línea del `.env`, como antes | Las librerías oficiales |

- **Nunca rompe tu proyecto.** Cada 2 segundos, la sonda revisa en segundo plano si el mapa está abierto. Si está cerrado, la llamada va directo a la IA. Si el mapa se cierra a mitad de una llamada, se reintenta directo siempre que el cuerpo se pueda volver a mandar.
- **Solo toca llamadas a IA.** Únicamente las que van a las direcciones oficiales conocidas (Anthropic, OpenAI, Gemini, DeepSeek, Groq, Mistral, OpenRouter, xAI). Todo lo demás (base de datos, pagos, etc.) pasa sin tocarse. No lee ni guarda llaves.
- **Vive en tu carpeta de usuario** (`~/.peru-de-agentes`), no dentro del mapa. Si borras o mueves la carpeta del mapa, tus proyectos siguen arrancando. Cada vez que abres el mapa, la sonda se actualiza.
- **«Quitar» deja todo como estaba.** Saca el bloque del `.npmrc` (y borra el archivo si lo había creado el mapa) y borra el `.pth`. Si el `.npmrc` ya tenía `node-options`, se respeta y se suma.
- **Límites.** En Node, la sonda se carga cuando arrancas con `npm run …` (o `pnpm`); si arrancas con `node archivo.js` directo, no. En Python, solo si el proyecto usa su entorno virtual.

## 20. Bun y el modo «toda la computadora»

Con `.npmrc`, la sonda entra cuando el proyecto se arranca con `npm run`, `npx` o `pnpm`. Para cubrir las otras formas de arrancar:

- **Bun.** Si el proyecto tiene `bun.lock`, el mapa pone `preload = [".../sonda.mjs"]` en su `bunfig.toml`, al principio del archivo, para no meterse en sus secciones. Si el proyecto ya tiene su propio `preload`, no lo toca. Probado con Bun 1.4.
- **Modo «toda la computadora».** Es opcional y viene apagado; se activa en Conectar → Avanzado. Pone `--import=…/sonda.mjs` en la `NODE_OPTIONS` de tu usuario: en Windows con PowerShell (`[Environment]::SetEnvironmentVariable(..., 'User')`), y en macOS y Linux con un bloque marcado en `.zshrc`, `.bashrc` o `.profile`. Así cubre `node archivo.js`, pm2, el botón Debug de VS Code y los proyectos que arranca un agente.
  - **Sin parámetros, la sonda decide sola si actúa.** Busca en `~/.peru-de-agentes/proyectos.json` si el archivo que se ejecuta (`process.argv[1]`) está dentro de una carpeta conectada. Si no lo está (por ejemplo, el propio Claude Code o cualquier otro programa Node), no hace nada.
  - **Se respeta lo que ya tenías.** Si tu `NODE_OPTIONS` tenía otras opciones, se suman, y al apagar se quita solo lo nuestro.
  - **El riesgo, dicho claro:** con el modo activo, si borras a mano la carpeta `~/.peru-de-agentes`, Node no arranca porque no encuentra la sonda. Por eso el mapa nunca la borra sola y la interfaz avisa que se apague con el botón.
  - **Probado:** en Linux de punta a punta, con el modo activo y `node src/index.js` sin npm. En Windows solo con pruebas que simulan PowerShell.

## 21. Sin nada de internet al abrir el mapa

Las letras (DM Mono y Roboto Slab, con licencia SIL OFL) y Three.js r128 (licencia MIT) vienen dentro de `public/fuentes` y `public/vendor`, con sus licencias. Antes se descargaban de Google Fonts y de cdnjs, y eso traía tres problemas:

- Al cargar, la pantalla parpadeaba: salía otra letra y luego cambiaba a la nuestra.
- Sin internet, el mapa no abría.
- El mapa le avisaba a Google y a Cloudflare cada vez que lo abrías, lo que contradecía «todo se queda en tu computadora».

Ahora abrir el mapa no hace ningún pedido externo. Las letras usan `font-display: block` y se precargan, así que aparecen directo con su forma final.

## 22. Tarifas oficiales, con fecha, y el costo guardado con cada llamada

Las tarifas de fábrica eran de ejemplo: Sonnet salía a $3/$15 por millón cuando Sonnet 5.5 cuesta $2/$10, y GPT-4o mini a $2/$10 cuando cuesta $0.15/$0.60. El costo salía inflado. Ahora `config/tarifas.json` trae los precios de las páginas oficiales (27 nov 2026), con:

- **Caché por modelo.** Sonnet 5.5 y Opus 5.5 cobran la lectura de caché a 0.05× y Fable 5.2 a 0.025×, no al 0.1× de siempre. OpenAI y Gemini también anotan sus tokens de caché. Si un modelo no tiene precio de caché, esa parte se cobra como entrada normal: el costo nunca sale por debajo de lo real.
- **Tramos de prompt largo.** Haiku 5.5 cobra 5× si el prompt pasa de 100 000 tokens; Gemini 2.5 Pro y 3.1 Pro, más caro sobre 200 000.
- **Proveedor.** Una tarifa de Anthropic no se aplica a una llamada que pasó por OpenRouter.

**Cada gasto queda con el precio de su día**, por dos caminos:

1. El costo se guarda en `datos/eventos.jsonl` junto con la llamada (`_coste`). Al reiniciar se usa ese número, no se recalcula. Los datos de versiones anteriores se fijan una vez, la primera vez que arranca esta versión.
2. Una tarifa puede tener `"desde"`. Al buscar el precio de una llamada solo cuentan las reglas que ya regían en su fecha.

Solo se recalculan las llamadas que **no tenían** precio, cuando por fin lo tienen.

## 23. «Actualizar tarifas»: datos, con tu visto bueno

Leer las páginas de precios con un scraper se rompería cada vez que cambian su diseño. Se usa una lista mantenida: por defecto la de LiteLLM (comunidad, actualizada seguido), y `TARIFAS_URL` permite otra, incluso una propia con el formato de este proyecto.

- El mapa compara y muestra lo que importa: **cómo cambia el precio de tus modelos**. Solo aplica si aceptas, y la búsqueda vence a los 15 minutos.
- Modelo nuevo: se agrega sin fecha (completa las llamadas pasadas que no tenían precio). Precio distinto: se agrega con `"desde"` = ahora. Igual: no cambia nada.
- Si la lista trae menos detalle (por ejemplo, sin precio de caché), eso no cuenta como cambio y no borra lo que ya sabíamos.
- Se guarda en `datos/tarifas.json` **solo lo que agregaste**, encima de las tarifas de fábrica. Así, al bajar una versión nueva del mapa, también te llegan sus precios.

## 24. Límites que avisan, dicen quién y te dejan elegir

Siguen siendo reglas, sin IA: sumar el gasto del periodo y comparar contra el tope.

- **Ámbitos:** todo, un animal, un proyecto (nuevo), una región o un proveedor; por hora, día o mes.
- **Quién gastó:** dentro del periodo se suma por animal + modelo + proyecto y se nombra al mayor.
- **Las tres respuestas:** *Subir* cambia el tope y no repite los avisos ya dados; vuelve a avisar al acercarse al tope nuevo. *Posponer* silencia (y levanta la pausa) por un rato; al vencer, si sigues pasado, llega un recordatorio. *Ignorar hoy* silencia hasta la medianoche.
- **Avisar, no cortar.** Ningún límite corta las llamadas de tus proyectos: el intermediario y la sonda nunca bloquean. `pausar` solo detiene las tareas del mapa y a quien consulte `/permiso`. Cortar llamadas reales podría romper un proyecto a mitad de un trabajo; si algún día se agrega, será una opción que tú activas.
- Los límites de fábrica ahora son $2 por día y $20 por mes, sin pausa. Se guardan en `datos/limites.json` con lo que pospusiste o ignoraste, y sobreviven a un reinicio.

## 25. Avisos al celular: ntfy y Telegram

Se eligieron porque no piden cuenta de pago ni servidor propio, y los dos funcionan en Android y iPhone. ntfy es lo más simple (instalar la app y suscribirse a un tema); Telegram sirve a quien ya lo usa. WhatsApp quedó fuera: su API oficial pide una cuenta de empresa verificada.

- Solo viaja el texto de la alerta. El título va codificado (`=?UTF-8?B?…?=`) porque las cabeceras HTTP no aceptan tildes.
- Los botones de subir, posponer o ignorar están en el mapa, no en la notificación: un botón en el celular tendría que llegar a `127.0.0.1`, que es tu computadora, y desde el celular no se puede.
- Si un aviso falla (sin internet, token malo), se anota en la consola y el mapa sigue. El error nunca incluye el token.

## 26. Selector de modelos propio (agrupado y con buscador)

El desplegable nativo del navegador (`<datalist>`) filtra por lo que ya está escrito: con un modelo puesto casi no mostraba nada y no tenía orden. Ahora el mapa trae un selector propio: se abre al hacer clic, agrupa por proveedor (Claude, ChatGPT, Gemini, Llama y locales, Otros), ordena lo más nuevo primero y filtra por palabras («gem 3.8» encuentra Gemini 3.8 Flash). Sigue aceptando cualquier nombre escrito a mano. La lista sale del catálogo de tarifas, de los modelos de tu cuenta, de tu `.env` y de lo ya visto.

Catálogo de fábrica (2026-11-27): además de Claude, GPT y Gemini, trae Grok (xAI), Mistral, DeepSeek y gpt-oss en Groq. DeepSeek y los Llama de Groq quedan «no verificados» (DeepSeek cobra distinto de día y de noche, y Groq pasó Llama a «consultar ventas»): el mapa los avisa como aproximados hasta que pulses «Actualizar tarifas». Llama y otros abiertos locales (Ollama) cuestan $0.

## 27. Dieciséis animales (v1.6)

Con más de 80 modelos en el catálogo, diez animales se quedaban cortos. Se sumaron seis, dos por región, cada uno con su figura 3D, voz, comida, ficha y tareas de ejemplo: Delfín y Tortuga marina (costa, nadan), Oso de anteojos y Vizcacha (sierra), Tucán y Perezoso (selva). Los animales no cambian de modelo por sí solos: tú eliges cuál es cuál al agregarlos. Los datos viejos no se mueven: cada llamada ya guardada conserva su animal. Una prueba comprueba que `config/agentes.json` y el mapa tengan siempre los mismos animales.


## 28. Tarjetas propias para DeepSeek, Grok, Mistral, Groq y OpenRouter (v1.7.0)
Antes solo había Claude, Gemini, "OpenAI o compatible" y Ollama. Ahora cada proveedor compatible con OpenAI tiene su llave (`*_API_KEY`), su modelo (`*_MODELO`) y su dirección oficial fija en `COMPATIBLES` (`servidor/proveedores.js`). Sirven para las tareas del mapa y como sustitutos si falta el proveedor preferido de la región. Las llaves siguen sin llegar al navegador. Los proyectos ya se podían conectar a los 9 proveedores; esto solo añade las tarjetas de llaves.

## 29. Los animales de una regla quedan guardados para su modelo (v1.7.4)
Un modelo sin regla (por ejemplo un Llama de Groq) podía caer en el Pelícano, que es de Haiku, y entonces la ficha decía "Usará Claude · Haiku". Ahora los modelos sin regla eligen primero entre los animales que no están guardados para otro modelo. Al arrancar, los que ya habían caído mal se mueven solos, con sus llamadas. Si el modelo de un animal es de un proveedor sin llave, la tarea usa otro y lo dice.

## 30. Revisión de todos los proveedores (v1.8.0)
Se probó cada proveedor solo, con varios de sus modelos: a quién se asigna, a qué dirección llama y qué precio usa (`test/todos-los-proveedores.test.js`).
- Precios nuevos con fuente oficial: DeepSeek Flash y V4 Pro (con caché y la mitad fuera de hora punta: lun–vie 01–04 y 06–10 UTC; los feriados chinos no se descuentan, así que esos días el mapa puede marcar un poco de más), alias `-latest` de Mistral, Codestral, Devstral, Ministral 3, `o4-mini`, Llama 4 Scout y Kimi K2 en Groq. Llama 3.x en Groq pasa a verificado.
- Sin precio a propósito: `grok-code-fast-1` (fuentes contradictorias y xAI lo está retirando), `deepseek-chat`/`deepseek-reasoner` (ya no aparecen en la página oficial), `mistral-large-latest` queda como no verificado.
- OpenRouter: el mapa le pide el coste exacto (`usage.include`) y lo usa en vez de la tarifa.
- Un modelo "marca/modelo" usa el proveedor que tengas conectado (Groq u OpenRouter).

## 31. Rechazar Host no local en todas las rutas (v1.8.1)
Antes la defensa contra DNS rebinding solo miraba los pedidos con Origin (los que escriben). Una web maliciosa podía, en teoría, leer por GET tus eventos (proyectos, modelos, costes; nunca llaves). Ahora cualquier pedido desde esta computadora con un Host que no sea 127.0.0.1, localhost, [::1], host.docker.internal o el HOST configurado recibe 403.

## 32. El límite de cada animal en el Centro de control es un límite real (v1.8.5)
En modo real las casillas "Límite $" estaban desactivadas. Ahora crean, cambian o quitan un límite diario real (`agente:<id>`, por día) con los mismos avisos del 50, 80 y 100 % que «Tus límites» en Gastos. Siguen sin cortar llamadas. En la demo la casilla sigue siendo solo visual. Los interruptores «Activo» siguen desactivados en modo real.

## 33. Modo VPS: cada uno en su propio servidor (v1.9.0)

Para que el mapa cuente aunque la computadora esté apagada, tiene que vivir en un servidor prendido. Se descartó un servidor central del proyecto: costaría dinero que crece con cada usuario y concentraría las llaves de API de todos, que es justo lo que este proyecto evita. Cada uno lo pone en **su** VPS con un instalador (`vps/instalar.sh`) o Docker.

- **Sin IA en nada de esto:** son reglas (sesión, token, comparar dominios). Si una IA se cae, no cambia nada.
- **Nada es de confianza por venir de 127.0.0.1**, porque Caddy, que pone el HTTPS, está en la misma máquina. En modo VPS todo pide sesión (clave de acceso → cookie `HttpOnly`, `Secure`, `SameSite=Strict`) o token.
- **Token en la dirección** (`/k/<TOKEN>/anthropic/<proyecto>`), porque la cabecera `Authorization` ya la usa la llave del proveedor. Ese token solo sirve para el intermediario, `/evento` y `/permiso`: no abre el mapa.
- **Límite de intentos:** 5 claves malas por IP → 15 minutos de bloqueo. Se compara con tiempo constante.
- **Sin dominio también funciona**, con `IP.sslip.io`, para que nadie se quede fuera por no tener dominio.
- Se apagan en el VPS las funciones que tocan carpetas (buscar proyectos, la sonda).

## 34. Comparar con la factura, en vez de prometer una precisión (v1.10.0)

No se publica un «98 % de precisión» sin haberlo medido. En su lugar, Gastos tiene «Comparar con tu factura»: la persona escribe lo que le cobró el proveedor en un período y el mapa muestra su cálculo al lado, con la diferencia. Las comparaciones se guardan (`datos/comparaciones.json`) y se resumen en un error medio real, con fecha, que sí se puede citar.

- **Sin IA y sin conexión a la factura del proveedor:** es una resta y una división sobre lo que el mapa ya registró (sin eventos de prueba). No hay forma simple y segura de leer la factura de todos los proveedores.
- **No toca los costos:** solo compara. El pasado no se reescribe (decisión de tarifas con fecha).
- **Honestidad sobre las causas:** cuota gratis, herramientas con cobro aparte, otros programas con la misma llave y precios desactualizados explican la mayoría de las diferencias, y la pantalla lo dice.
- Las comparaciones con factura $0 o sin llamadas se guardan pero no entran al promedio, porque el porcentaje no significaría nada.

## 35. Las pruebas nunca leen tu .env; el mapa se abre como programa (v1.13.0)

- **Bug:** `servidor/index.js` cargaba el `.env` al importarse. Las pruebas lo importan, así que veían las llaves reales y una de ellas mandó un aviso de límite de verdad al Telegram del dueño (modelo de prueba `claude-x`). Ahora el `.env` se lee solo al arrancar el mapa, y `test/aislamiento.test.js` lo vigila.
- **Ventana propia:** con doble clic, si hay Chrome o Edge se abre con `--app` (sin pestañas ni barra de direcciones). Si no hay, o si falla, se abre el navegador normal. Es una preferencia de presentación, no una dependencia: `ABRIR_COMO_APP=0` la apaga.
- **Instalable:** `manifest.webmanifest` permite «Instalar app» desde el navegador. Los archivos de la página usan rutas relativas para que la demo de GitHub Pages (que vive en `/peru-de-agentes/`) cargue el 3D y las letras.
- **Bienvenida:** 4 pasos la primera vez (se guarda en el navegador que ya la viste) y el botón **?** para volver a verla. Sin servidor ni IA: es texto fijo.
