"""Reporta una llamada desde Python, sin librerías externas.

    from reportar import reportar
    reportar(modelo="gpt-...", tokens_in=1200, tokens_out=340, latencia_ms=950)
"""
import json
import os
import urllib.request

URL = os.environ.get("URL_AGENTES", f"http://127.0.0.1:{os.environ.get('PUERTO', '4321')}")


def reportar(**evento):
    cabeceras = {"Content-Type": "application/json"}
    if os.environ.get("TOKEN_EVENTOS"):
        cabeceras["Authorization"] = f"Bearer {os.environ['TOKEN_EVENTOS']}"
    req = urllib.request.Request(f"{URL}/evento", data=json.dumps(evento).encode(), headers=cabeceras, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=3) as r:
            datos = json.load(r)
    except urllib.error.HTTPError as e:
        print("[Perú de Agentes] evento rechazado:", json.load(e).get("errores"))
        return None
    except OSError:
        return None  # el mapa está apagado: tu agente sigue igual
    for a in datos.get("alertas", []):
        print("[Perú de Agentes] ⚠", a["mensaje"])
    return datos


if __name__ == "__main__":
    print(reportar(modelo="claude-haiku-5-5", tokens_in=800, tokens_out=200, latencia_ms=700, tarea="Prueba desde Python"))
