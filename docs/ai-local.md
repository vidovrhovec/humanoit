# Local AI models

The AI tab and the AI provider settings speak plain OpenAI-compatible HTTP, so any server that implements `/v1/chat/completions` or `/v1/images/generations` works — including one running on this computer. The Companion makes the calls server-side, so keys stay on the machine and the browser never sees them.

## Chat — Ollama

Ollama (MIT) serves an OpenAI-compatible API on port 11434 and keeps a model library with GPU support (CUDA, Metal, Vulkan).

```
ollama pull qwen3:14b
ollama serve
```

In **Settings → Integrations → AI chat** press **Use local server** (endpoint `http://127.0.0.1:11434/v1`, key `ollama`, model `qwen3:14b`) or type the same values. Any bearer string is accepted; the model field is the Ollama tag. The assistant answers the editor's JSON contract (`{"reply":…,"actions":[…]}`), so pick an instruct model of at least 8B parameters — `qwen3:14b`, `llama3.1:8b-instruct` or `mistral:7b-instruct` all follow it reliably; tiny models tend to drop the actions array.

## Images — LocalAI with Stable Diffusion

LocalAI (MIT) serves `/v1/images/generations` on port 8080 with `stable-diffusion.cpp` backends, which is true text-to-image — unlike img2img-only checkpoints, which need a base picture first.

```
local-ai --gallery stable-diffusion.cpp
```

In **Settings → Integrations → AI image** press **Use local server** (endpoint `http://127.0.0.1:8080/v1`, key `localai`) and set the model to the checkpoint LocalAI loaded. Weights and their terms: SD 1.5 and SDXL carry the CreativeML OpenRAIL++-M licence (free use, share-alike on derivatives), FLUX.1-schnell is Apache-2.0. Every rendered reference still carries the house style line from the AI tab.

## Other local bridges

- **llama.cpp server** (MIT): `llama-server -m model.gguf --port 8081` → endpoint `http://127.0.0.1:8081/v1`.
- **ComfyUI** (GPL-3, separate process): best checkpoint control and img2img, but its own `/prompt` API — bridge it behind any OpenAI-shaped wrapper if you want it here.
- **Cloud fallbacks** keep working unchanged: OpenAI, OpenRouter, vLLM and anything else with the same two routes.

## Checking a local server

```
curl http://127.0.0.1:11434/v1/models
curl http://127.0.0.1:8080/v1/models
```

Both answers list what the server can serve. If an image model is missing from that list, the provider will answer `503`/`404` and the AI tab shows the provider's own message — the editor wraps provider outages as 502 only when the response is not usable JSON.
