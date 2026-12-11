# Guía rápida · Perú de Agentes

Un mapa 3D del Perú donde cada animal es una IA. Ves cuánto gasta cada una, quién trabaja y quién falla. Todo corre en tu computadora y tus llaves no salen de ella.

> Dentro del mapa tienes esta misma guía: sale sola la primera vez y la vuelves a ver con el botón **?** de arriba.

## 1. Abrirlo

Necesitas [Node.js](https://nodejs.org) 20 o más (la versión LTS).

- **Windows:** doble clic en `Iniciar.bat`. La primera vez te pregunta si quieres un **icono en el Escritorio**: escribe `S` y desde ahí lo abres siempre. Si dijiste que no, abre `Crear icono en el Escritorio.bat`.
- **Mac:** doble clic en `Iniciar.command`. **Linux:** `./Iniciar.sh`.
- **Con terminal:** `npm run iniciar` (o `npm start` sin abrir ventana).

Si tienes Chrome o Edge, el mapa se abre **en su propia ventana, como un programa**. Si no, en tu navegador de siempre. La dirección es la que sale en la ventana negra (normalmente `http://127.0.0.1:4321`).

Deja abierta la ventana negra mientras lo usas. Para cerrarlo, ciérrala.

## 2. Conectar tu IA

1. Pulsa **Conectar** (arriba a la derecha).
2. Elige tu proveedor: Claude, Gemini, OpenAI (o compatibles como DeepSeek, Mistral, Groq, OpenRouter, xAI) u Ollama.
3. Pega tu llave, pulsa **Probar** y luego **Guardar**.

Basta con uno. Ollama es gratis y no pide llave. Tu llave se guarda solo en el archivo `.env` de tu computadora.

## 3. Ver tus proyectos en vivo

En **Conectar → Ver tus proyectos en vivo**:

- **Uno por uno:** escribe el nombre del proyecto, pulsa **Agregar a la lista**, elige su IA y copia la línea que te da (por ejemplo `ANTHROPIC_BASE_URL=http://127.0.0.1:4321/anthropic/MiProyecto`) en el `.env` de ese proyecto.
- **Todos de una vez:** elige la carpeta donde están tus proyectos, marca los que quieras y pulsa **Conectar seleccionados**. Se puede deshacer.

Después reinicia esos proyectos. Mientras la línea esté puesta, **el mapa tiene que estar abierto**. Para volver a lo normal, bórrala.

Gemini no se conecta desde el `.env`: su SDK pide la dirección en el código (`httpOptions.baseUrl`).

## 4. Usar el mapa

- **Costa, Sierra y Selva:** lo que gasta cada región.
- **Abajo:** gasto, tokens, tareas y errores.
- **Agentes:** pulsa **Darle una tarea** en un animal. Puede devolver texto o archivos, y con **Mandar a otro animal** pasas el resultado a otro. El costo de todo el trabajo se suma solo.
- **Control:** pon límites de gasto. Te avisa al 80 % y al 100 %, también por Telegram, Discord, Slack o ntfy.

## 5. Si algo falla

- **Todo en $0:** aún no conectaste nada, o tu proyecto no se reinició.
- **No abre:** revisa que Node.js esté instalado (`node -v` debe decir 20 o más).
- **"El puerto ya está ocupado":** ya tienes el mapa abierto. Búscalo o cambia `PUERTO` en el `.env`.
- **Proyecto en "Esperando su primera llamada":** se pone en verde cuando tu proyecto use la IA.

## 6. Seguridad

- El mapa solo acepta conexiones de tu propia computadora (`127.0.0.1`).
- Tus llaves y tus datos se quedan en tu carpeta (`.env` y `datos/`), y ninguno se sube al repositorio.
- ¿Encontraste un problema de seguridad? Repórtalo en privado desde la pestaña **Security** del repo.
