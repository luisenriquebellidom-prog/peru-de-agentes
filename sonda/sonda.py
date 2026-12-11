# Sonda de Perú de Agentes para proyectos Python.
#
# El mapa la activa solo, con un archivo peru_de_agentes.pth dentro del entorno virtual del proyecto
# (.venv, venv o env). Python lo lee al arrancar, así que no se cambia nada de tu código.
#
# Qué hace: cuando tu proyecto llama a Claude, OpenAI, Gemini, DeepSeek, Groq, Mistral, OpenRouter o
# xAI —con la librería oficial, httpx, requests, aiohttp o urllib—, manda esa llamada por el mapa para
# que cuente tokens, costo y errores. Si el mapa está cerrado, va directo a la IA como siempre.
# Qué NO hace: no lee ni guarda tus llaves, no toca ninguna otra llamada.
#
# Las librerías se arreglan recién cuando tu código las importa: si no usas IA, no pasa nada.

import importlib.abc
import importlib.util
import socket
import sys
import time
from urllib.parse import quote, urlsplit

try:
    PUERTO = int(PUERTO)  # noqa: F821  (lo pone la línea del .pth)
except Exception:
    PUERTO = 4321
try:
    PROYECTO = quote(str(PROYECTO), safe='')  # noqa: F821
except Exception:
    PROYECTO = 'proyecto'

MAPA = f'http://127.0.0.1:{PUERTO}'
DESTINOS = {
    'api.anthropic.com': ('anthropic', ''),
    'api.openai.com': ('openai', ''),
    'generativelanguage.googleapis.com': ('gemini', ''),
    'api.deepseek.com': ('deepseek', ''),
    'api.groq.com': ('groq', '/openai'),
    'api.mistral.ai': ('mistral', ''),
    'openrouter.ai': ('openrouter', '/api'),
    'api.x.ai': ('xai', ''),
}
_estado = {'vivo': None, 'cuando': 0.0}


def _vivo():
    """¿Está el mapa abierto? Se pregunta como mucho cada 2 s y tarda menos de 0,3 s."""
    ahora = time.monotonic()
    if _estado['vivo'] is not None and ahora - _estado['cuando'] < 2:
        return _estado['vivo']
    try:
        s = socket.create_connection(('127.0.0.1', PUERTO), timeout=0.25)
        s.close()
        v = True
    except OSError:
        v = False
    _estado.update(vivo=v, cuando=ahora)
    return v


def al_mapa(url):
    """Dirección real de una IA → la misma llamada pasando por el mapa (o None)."""
    try:
        p = urlsplit(str(url))
    except Exception:
        return None
    if p.scheme != 'https' or p.hostname not in DESTINOS:
        return None
    ruta, prefijo = DESTINOS[p.hostname]
    if prefijo and not p.path.startswith(prefijo):
        return None
    if not _vivo():
        return None
    return f"{MAPA}/{ruta}/{PROYECTO}{p.path[len(prefijo):]}" + (f'?{p.query}' if p.query else '')


# ---- Arreglos por librería: se aplican al importarla ----

def _httpx(m):
    def envolver(clase):
        original = clase.send
        if getattr(original, '_pda', False):
            return
        es_async = clase.__name__ == 'AsyncClient'

        def cambiar(request):
            nuevo = al_mapa(request.url)
            if nuevo:
                request.url = m.URL(nuevo)
                request.headers['host'] = f'127.0.0.1:{PUERTO}'

        if es_async:
            async def send(self, request, *a, **k):
                cambiar(request)
                return await original(self, request, *a, **k)
        else:
            def send(self, request, *a, **k):
                cambiar(request)
                return original(self, request, *a, **k)
        send._pda = True
        clase.send = send
    envolver(m.Client)
    envolver(m.AsyncClient)


def _requests(m):
    sesion = m.sessions.Session
    original = sesion.send
    if getattr(original, '_pda', False):
        return

    def send(self, request, **k):
        nuevo = al_mapa(request.url)
        if nuevo:
            request.url = nuevo
        return original(self, request, **k)
    send._pda = True
    sesion.send = send


def _aiohttp(m):
    clase = m.ClientSession
    original = clase._request
    if getattr(original, '_pda', False):
        return

    async def _request(self, method, str_or_url, *a, **k):
        nuevo = al_mapa(str_or_url)
        return await original(self, method, nuevo or str_or_url, *a, **k)
    _request._pda = True
    clase._request = _request


def _urllib(m):
    clase = m.OpenerDirector
    original = clase.open
    if getattr(original, '_pda', False):
        return

    def open_(self, fullurl, *a, **k):
        if isinstance(fullurl, str):
            fullurl = al_mapa(fullurl) or fullurl
        else:
            nuevo = al_mapa(fullurl.full_url)
            if nuevo:
                fullurl.full_url = nuevo
                fullurl.remove_header('Host')
        return original(self, fullurl, *a, **k)
    open_._pda = True
    clase.open = open_


ARREGLOS = {'httpx': _httpx, 'requests': _requests, 'aiohttp': _aiohttp, 'urllib.request': _urllib}


class _Gancho(importlib.abc.MetaPathFinder):
    """Cuando tu código importa una de esas librerías, se le aplica su arreglo justo después."""

    def find_spec(self, nombre, path, target=None):
        if nombre not in ARREGLOS:
            return None
        sys.meta_path.remove(self)
        try:
            spec = importlib.util.find_spec(nombre)
        finally:
            sys.meta_path.insert(0, self)
        if spec is None or spec.loader is None or not hasattr(spec.loader, 'exec_module'):
            return spec
        cargar = spec.loader.exec_module

        def exec_module(modulo):
            cargar(modulo)
            try:
                ARREGLOS[nombre](modulo)
            except Exception:
                pass  # si algo cambia en la librería, tu proyecto sigue igual, solo no se mide
        spec.loader.exec_module = exec_module
        return spec


try:
    for _nombre in ARREGLOS:
        if _nombre in sys.modules:  # ya importada antes que la sonda
            try:
                ARREGLOS[_nombre](sys.modules[_nombre])
            except Exception:
                pass
    sys.meta_path.insert(0, _Gancho())
except Exception:
    pass
