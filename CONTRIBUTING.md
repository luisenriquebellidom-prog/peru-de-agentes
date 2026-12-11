# Cómo contribuir a Perú de Agentes

Gracias por querer ayudar. El código es público y toda ayuda es bienvenida. Está bajo la licencia [PolyForm Shield 1.0.0](LICENSE): se puede usar y modificar para casi todo, menos para vender un producto que compita con Perú de Agentes. Al enviar una contribución aceptas que quede bajo esa misma licencia y que Avasol Tech & AI pueda ofrecerla también bajo otras condiciones (por ejemplo, una licencia comercial aparte).

## Formas de ayudar

- **Reportar errores.** Abre un *Issue* con qué hiciste, qué esperabas y qué pasó. Una captura ayuda. **Nunca pegues tus llaves de API.**
- **Proponer funcionalidades.** Abre un *Issue* contando qué necesitas y para qué.
- **Mejorar la documentación.** Erratas, ejemplos, traducciones.
- **Añadir proveedores.** Se agregan en `servidor/proveedores.js` (`COMPATIBLES`) y sus tarifas en `config/tarifas.json`. Mira cómo están Groq o Mistral y copia el patrón.
- **Corregir tarifas.** Si un precio cambió, abre un PR con el enlace a la página oficial del proveedor.
- **Compartir tu implementación.** Si lo conectaste a algo interesante, cuéntalo.

## Cómo enviar un cambio (Pull Request)

1. Haz un *fork* y crea una rama.
2. Necesitas Node 20 o superior. **No hay `npm install`**: el proyecto no tiene dependencias, y la idea es que siga así.
3. Haz tu cambio y corre `npm test`. Todas las pruebas deben pasar.
4. Si agregas algo, agrega su prueba en `test/`.
5. Abre el PR explicando qué cambia y por qué.

## Reglas del proyecto

- **Cero dependencias** en el servidor.
- **Las llaves nunca salen de la computadora ni se muestran en el navegador.**
- **Los costes y límites no usan IA**: son reglas y sumas que se pueden revisar.
- Mantén el estilo del código que ya existe.

## Seguridad

Si encuentras una vulnerabilidad, no la publiques en un Issue. Mira [SECURITY.md](SECURITY.md).
