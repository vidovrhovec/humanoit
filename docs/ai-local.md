# Local AI models

The AI tab and the AI provider settings speak plain OpenAI-compatible HTTP, so any server that implements `/v1/chat/completions` or `/v1/images/generations` works — including one running on this computer. The Companion makes the calls server-side, so keys stay on the machine and the browser never sees them. A local endpoint is **started on demand**: the first chat or render loads the model before the request leaves Companion.

## The local manager

Companion owns one directory, `~/.local/share/humanoit-ai` (override with `HUMANOIT_AI_HOME`):

| Path | Contents |
| --- | --- |
| `bin/ollama` | Ollama runtime (MIT), served on port 11434 |
| `sd/sd-server` | stable-diffusion.cpp server (MIT), served on port 8080 |
| `models/checkpoints/` | `sd_xl_base_1.0.safetensors` (CreativeML OpenRAIL++-M) |
| `logs/` | install and job logs |

The AI tab carries the controls: **Install runtimes**, **Download chat model**, **Download image model**, **Load chat**, **Load image** and **Unload models**. Every action is a tracked background job, so the status line shows running jobs and progress. Unloading kills the server process and issues `ollama stop`, which frees VRAM; the next request loads again. When an image loads while the chat model is resident, Companion stops the chat model first — a 14B chat model and an SDXL diffusion model compete for the same GPU.

## Chat — Ollama

```
ollama pull qwen3:14b
```

In **Settings → Integrations → AI chat** press **Use local server**: endpoint `http://127.0.0.1:11434/v1`, key `ollama` (any string), model `qwen3:14b`. Ollama serves `/v1/chat/completions` and `/v1/models` natively. The assistant answers the editor's JSON contract (`{"reply":…,"actions":[…]}`), so keep an instruct model of at least 8B parameters — `qwen3:14b`, `llama3.1:8b-instruct` or `mistral:7b-instruct` follow it reliably; tiny models tend to drop the actions array.

## Images — stable-diffusion.cpp server

`sd-server` exposes the OpenAI image endpoints (`/v1/images/generations`, `/v1/images/edits`, `/v1/models`) plus a native API with model management. Start it with the checkpoint and the model directory:

```
sd-server --listen-port 8080 --model-dir <ai-home>/models -m <ai-home>/models/checkpoints/sd_xl_base_1.0.safetensors
```

In **Settings → Integrations → AI image** press **Use local server**: endpoint `http://127.0.0.1:8080/v1`, key `local`, model `sd-cpp-local` (the name `/v1/models` reports once a model is configured). This is true text-to-image — unlike img2img-only checkpoints, which need a base picture first. Weights: SD 1.5 and SDXL carry the CreativeML OpenRAIL++-M licence; FLUX.1-schnell is Apache-2.0 and works the same way once its files sit in `models/checkpoints/`.

**Always state the native size.** Companion sends `size: 1024x1024` (SDXL and gpt-image-1 are trained there); omitting it lets `sd-server` fall back to 512x512, where SDXL collapses into silhouettes and faces melt. The AI tab's house style line also says `head to toe, entire figure in frame` so full-body references are not cropped at the waist.

## Other local bridges

- **llama.cpp server** (MIT): `llama-server -m model.gguf --port 8081` → endpoint `http://127.0.0.1:8081/v1`.
- **ComfyUI** (GPL-3, separate process): best checkpoint control and img2img, but its own `/prompt` API — bridge it behind any OpenAI-shaped wrapper if you want it here.
- **Cloud fallbacks** keep working unchanged: OpenAI, OpenRouter, vLLM and anything else with the same two routes.

## Checking a local server

```
curl http://127.0.0.1:11434/v1/models
curl http://127.0.0.1:8080/v1/models
```

Both answer with what the server can serve. If an image model is missing, the provider answers `503`/`500` and the AI tab shows the provider's own message — the editor wraps provider outages as 502 only when the response is not usable JSON. A `cudaMalloc out of memory` during a render means another process holds the GPU: unload the other model first (the Unload models button does both).
