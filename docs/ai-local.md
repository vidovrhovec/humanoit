# Local AI models

The AI tab and the AI provider settings speak plain OpenAI-compatible HTTP, so any server that implements `/v1/chat/completions` or `/v1/images/generations` works — including one running on this computer. The Companion makes the calls server-side, so keys stay on the machine and the browser never sees them. A local endpoint is **started on demand**: the first chat or render loads the model before the request leaves Companion.

## The local manager

Companion owns one directory, `~/.local/share/humanoit-ai` (override with `HUMANOIT_AI_HOME`):

| Path | Contents |
| --- | --- |
| `bin/ollama` | Ollama runtime (MIT), served on port 11434 |
| `sd/sd-server` | stable-diffusion.cpp server (MIT), served on port 8080 |
| `trellis/trellis-server` | trellis.cpp runtime (MIT) for TRELLIS.2 image-to-3D, served on port 8091 |
| `models/checkpoints/` | `sd_xl_base_1.0.safetensors` (CreativeML OpenRAIL++-M) |
| `models/trellis/` | TRELLIS.2 q8 GGUF weights (source model MIT, ~9.4 GB) |
| `logs/` | install and job logs |

The AI tab carries the controls: **Install runtimes**, **Download chat model**, **Download image model**, **Download 3D model**, **Load chat**, **Load image**, **Load 3D** and **Unload models**. Every action is a tracked background job, so the status line shows running jobs and progress. Unloading kills the server process and issues `ollama stop`, which frees VRAM; the next request loads again. Only one model family owns the 24 GB card at a time: loading image or 3D stops whatever was resident before.

**Models release themselves after the job.** When a chat reply, a render or a mesh generation finishes, Companion schedules an idle unload: image 60 s, mesh 30 s, chat 3 min (so a conversation does not pay the 14B model load again). A new request cancels the timer. `HUMANOIT_AI_IDLE_MS` overrides all three in milliseconds; a negative value keeps models resident. Companion exit stops every server it started.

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

## 3D mesh — TRELLIS.2 via trellis.cpp

`trellis-server` runs Microsoft's TRELLIS.2-4B (MIT code and weights) as a native GGML server, so image-to-3D needs no Python environment:

```
trellis-server --models <ai-home>/models/trellis --host 127.0.0.1 --port 8091 --res 1024
curl -F image=@front.png -F resolution=1024 http://127.0.0.1:8091/generate -o out.glb
```

Companion drives it through `POST /api/humanoit/ai-local/mesh` with `{"image":"data:image/png;base64,…"}`; the reply is `{"mesh":"data:model/gltf-binary;base64,…"}`, a UV-textured GLB (2048² atlas) in about **65 s on an RTX 3090** at resolution 1024. The server loads on demand and is released 30 s after the job. The generated reference always asks for a **straight front view** because the reconstruction model reads one view and cannot use mixed side/back renders.

**Why TRELLIS.2 and not TripoSR for a local mesh** (both MIT including weights):

| | TRELLIS.2 (trellis.cpp, q8) | TripoSR |
| --- | --- | --- |
| Quality | 512³–1536³ sparse voxel, open surfaces, PBR base colour/roughness/metallic/opacity; 300k faces, 2048² atlas at 1024 | 64³ triplane, ~1–2k faces, washed texture; smeared limbs, guessed back |
| Speed (RTX 3090) | 31 s at 512, 65 s at 1024 | under a second |
| Install | prebuilt CUDA binary + GGUF weights (no Python) | Python + PyTorch + torchmcubes (build-sensitive) |
| VRAM | 24 GB card comfortable; 1024 cascade runs from 16 GB | about 6 GB |
| Disk | ~0.7 GB runtime + 9.4 GB weights (q8) | ~2.5 GB Python stack + 1.7 GB |

TripoSR is only the better pick on a small GPU or when sub-second blockouts are enough. For a character reference that has to become the GLB the scene engine renders, TRELLIS.2 is worth the download.

## New Human wizard — opt-in local providers

The New Human wizard can use the same local image and 3D servers instead of Nano Banana and Tripo. This is an explicit test switch, not the default. Start Companion (and the Vite dev server when developing) with:

```
HUMANOIT_WIZARD_LOCAL=1 npm run companion
```

Use `HUMANOIT_WIZARD_LOCAL=image` to switch only the preview/master image provider or `HUMANOIT_WIZARD_LOCAL=mesh` to switch only the scan provider; the other provider stays on its existing remote path. When the variable is unset or empty, the wizard behaves exactly as before (Gemini + Tripo).

With the switch on, **Settings → New Human** shows **Local ready** for the switched provider and allows its toggle without an API key. The wizard fetches the same local models already installed through **Local AI** in Settings → Integrations. The local image branch uses `sd-server` on port 8080 (`/sdapi/v1/img2img` and `/sdapi/v1/txt2img`) and posts prompts derived from the approved brief and master reference. Preview views use the built-in fitting template for alignment: the cleaned template front, side and mirrored-back halves are the img2img starts for T-pose views, the approved master head crop starts the front face/hair preview, and the left profile is synthesized from the brief. The local scan branch sends the approved `face-front` (or body preview) to `trellis-server` on port 8091 through `localAi.mesh`; both models load on demand and release VRAM on the existing idle timers, and `characters`-style request completion also calls the idle release. A local scan stays in memory until polled or restarted; the cleared message asks you to resume instead of creating a second task.

Local preview images are only fitting references: SDXL can approximate the pose and outfit, but identity and garment details are limited compared with Nano Banana. The remote Gemini/Tripo paths remain complete and untouched when the switch is off. The generated master, previews and local GLB are stored in the same wizard/project locations as the remote results, so fitting, approval and project export continue unchanged.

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
