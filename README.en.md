# Perú de Agentes

🇪🇸 [Leer en español](README.md)

**AI agent observability on a 3D map of Peru.** Every animal is an AI model. All your projects that use Claude Sonnet add up on the sea lion, the ones on Haiku on the pelican, and each animal's card shows how much every project contributed. You see at a glance who is working, how much it has cost, who is failing and when a limit is crossed.

It tracks **tokens, cost, latency and errors** of your real LLM calls, precisely and with low overhead. It runs on your own computer, has zero dependencies and your API keys never reach the browser.

Works with Claude (Anthropic), OpenAI, Gemini, DeepSeek, Grok (xAI), Mistral, Groq, OpenRouter and Ollama.

A project by **Avasol Tech & AI**. Product and development: **Luis Enrique Bellido Machahuay**.

![Demo](docs/demo.gif)

**Try it without installing anything:** [live demo](https://luisenriquebellidom-prog.github.io/peru-de-agentes/) (simulated data).

![The full map](docs/capturas/01-mapa-completo.png)

## What it does (v1)

- Observes: a local proxy records every call (model, tokens, time, error). It does not store your prompts or answers.
- Prices each call with dated price tables (`config/tarifas.json`), including cache and long-context tiers.
- Warns when you cross a spending limit. It never blocks your calls.
- Finds the projects on your computer that use AI and connects them for you (reversible).
- Sends alerts through ntfy, Telegram, Discord or Slack (works while the map is running): limits at 50/80/100 %, repeated errors, finished tasks and a daily summary, each with its own switch.
- Adds up the cost of a whole job: when you hand one animal's work to another, the steps are chained and you see the total (also available for your own calls with `flujo` / the `x-pda-flujo` header).
- Lets you give a task to any animal from the map. It calls the real model with your keys, and can answer with files you download as a ZIP.
- Compares its numbers with your provider's invoice, so you know how close they are.
- Prices you add with "Actualizar tarifas" are kept in `datos/tarifas.json`, so a new version of the map does not erase them.

Not in v1: orchestrating agents. Planned for v2: recommended teams (balanced, powerful, budget or your own), a rules-first orchestrator that does not spend tokens to decide, and a mobile view.

## Quick start

1. Install [Node.js](https://nodejs.org) 20 or newer.
2. Download the repo (**Code → Download ZIP**) and unzip it.
3. Double-click `Iniciar.bat` (Windows) or `Iniciar.command` (Mac). On Linux: `./Iniciar.sh`.

Or from a terminal:

```bash
git clone https://github.com/luisenriquebellidom-prog/peru-de-agentes.git
cd peru-de-agentes
npm start        # open http://127.0.0.1:4321
npm run simular  # optional: fake events to see it move
npm test
```

Then press **Conectar** in the map to add your keys and connect your projects. The interface and the full documentation are in Spanish (see [README.md](README.md)).

## Run it 24/7 on your own VPS (experimental)

> **Experimental:** the installer has automated tests but has not been tried on a real VPS yet. Feedback in an issue is welcome.

Want it to keep counting while your computer is off? Put it on **your own VPS** (any Ubuntu/Debian server). You pay for it and your keys stay on your server; there is no central server.

```bash
git clone https://github.com/luisenriquebellidom-prog/peru-de-agentes.git
cd peru-de-agentes
sudo bash vps/instalar.sh
```

It installs Node and Caddy (free automatic HTTPS), creates an access password and keeps the map running. No domain? It uses a free one based on your IP. Docker version: `bash vps/docker.sh`. Full guide (Spanish): [docs/vps.md](docs/vps.md).

## Before publishing your fork

```bash
npm run revisar                  # what would be pushed
npm run revisar -- --historial   # old commits too
```

Zero-dependency check for API keys, Telegram and GitHub tokens, Discord and Slack webhooks, `.env` files and the `datos/` folder. It never prints a full key and exits with an error if it finds one. CI runs it on every push.

## Security

Local only, no telemetry, keys stay on your machine, routes that change settings accept only your own computer. See [SECURITY.md](SECURITY.md).

## Contributing

Contributions are welcome: bug reports, ideas, docs, new providers, price fixes. See [CONTRIBUTING.md](CONTRIBUTING.md) (in Spanish; English issues and PRs are fine).

## License

[PolyForm Shield 1.0.0](LICENSE). A project by **Avasol Tech & AI**. The code is public: free to use, study and modify, even in your business. The one thing you cannot do is **sell or offer a product that competes with Perú de Agentes**. Examples: measuring your own company's AI spend is fine; reselling a copy under another name, or offering it as a paid hosted service, is not. This is source-available, not OSI "open source". The text in [LICENSE](LICENSE) is what counts. If your case is unclear, open an issue first; a separate commercial license can be arranged with Avasol Tech & AI.
