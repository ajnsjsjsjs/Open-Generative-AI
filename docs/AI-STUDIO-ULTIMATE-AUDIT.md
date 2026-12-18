# AI Studio Ultimate — Technical Audit

Date: 2026-12-17  
Repository: `ajnsjsjsjs/Open-Generative-AI`  
Audited branch: `main`  
Base commit: `21cf0fe548d973301e20d76349a483e27de89314`  
Working branch: `ai-studio-ultimate/audit`

## Executive summary

The repository already contains substantial, real image- and video-generation functionality. The project should be extended rather than rebuilt. The current cloud generation path is tightly coupled to MuAPI, while local generation is available in the Electron desktop application through two separate engines.

This audit is a static source review. No build, generation, GPU benchmark, or automated test suite has been executed in this environment.

## Verified architecture

- **Web application:** Next.js App Router, with `components/StandaloneShell.js` mounting the React studio components exported by `packages/studio`.
- **Desktop application:** Electron + Vite, with `src/main.js` mounting the vanilla-JavaScript studio components under `src/components`.
- **Shared model/service code:** `packages/studio/src/models.js`, `packages/studio/src/muapi.js`, model capability/parameter helpers, and generation lifecycle utilities.
- **Local desktop bridge:** Electron IPC exposed through `electron/preload.js` and consumed by `src/lib/localInferenceClient.js`.
- **Submodules:** Vibe Workflow, Open Poe AI agents, and Open AI Design Agent are Git submodules.

The repository is a fork of `Anil-matcha/Open-Generative-AI`. At the time of this audit, the fork's `main` and upstream `main` point to the same commit SHA. The audit branch was created from that commit; the original `main` branch has not been changed.

## Existing image and video capabilities

### Cloud generation

`packages/studio/src/muapi.js` contains implemented submission and polling functions for text-to-image, image-to-image, text-to-video, image-to-video, video-to-video, and related media workflows. The browser application routes requests through its Next.js proxy; the service implementation uses the MuAPI API base URL.

The model catalog contains these top-level entries in `packages/studio/src/models.js` (counted from the source arrays):

| Catalog | Entries |
|---|---:|
| Text-to-image | 94 |
| Image-to-image | 98 |
| Text-to-video | 127 |
| Image-to-video | 211 |
| Video-to-video | 92 |
| Audio | 28 |
| Recast | 3 |
| Motion control | 4 |

These are catalog entries, not a guarantee that every endpoint is currently available, enabled for every API key, or free. Model names and provider labels in the catalog do not mean the application directly integrates each vendor's API: the current cloud request path is routed through MuAPI.

### Local image generation

The Electron app integrates `stable-diffusion.cpp` (`sd.cpp`) and includes a local catalog of image models. The local catalog has 13 entries in total, including the separate Wan2GP catalog; the sd.cpp models include SD 1.5, SDXL, and Z-Image variants.

The Windows implementation detects NVIDIA hardware and can select CUDA binaries. It also checks for CUDA runtime DLLs and warns when a CUDA build may fall back to CPU. Model and engine files are stored under the application's user-data directory, not installed as system-wide drivers.

### Local video and larger image generation

The Electron app integrates Wan2GP in two modes:
- Local folder: runs the user's Wan2GP Python environment and `wgp.py --process`.
- Remote server: connects to a user-run Wan2GP MCP endpoint and transfers inputs/results.

The current Wan2GP catalog has seven entries: two image models (Flux and Qwen Image) and five video workflows (including Wan 2.1 1.3B, Wan 2.2 T2V/I2V, Hunyuan Video, and LTX-2 Distilled).

The repository describes Wan 2.1 1.3B as the lightest option at roughly 8 GB VRAM. Larger 14B and 22B models are significantly more demanding and must be benchmarked against the actual GPU, VRAM, RAM, and model settings.

## Important architectural gaps

1. **Two separate frontends:** Electron/Vite uses vanilla JS components in `src/components`; the web app uses React components in `packages/studio`. They do not share one UI implementation.
2. **Local inference is desktop-only:** the vanilla Electron components use `localInferenceClient`; the React components in `packages/studio` call the MuAPI service and do not currently expose the same local-engine controls.
3. **Cloud provider coupling:** generation functions in `packages/studio/src/muapi.js` are centered on MuAPI. A model's `provider` field is catalog metadata, not a pluggable transport adapter.
4. **BYOK rather than a complete SaaS billing backend:** the existing experience expects the user to supply a MuAPI key. A commercial multi-user service would need authentication, secure server-side key/credential handling, billing/credits, quotas, rate limits, and usage accounting.
5. **History persistence:** generation and upload history are primarily browser/local storage. A multi-device account library would require a persistent storage layer.
6. **Verification gap:** the repository contains unit tests for polling, local inference helpers, Wan2GP, uploads, and other utilities, but they have not been run as part of this static audit.

## Security and reliability items to review before production

- Keep provider API keys out of client bundles and logs; prefer server-side secret storage for any new cloud providers.
- Review the current proxy routes, request-size limits, timeouts, allowed upstream hosts, and error handling before adding more providers.
- The current Content Security Policy permits `unsafe-inline` and `unsafe-eval`; assess whether these can be reduced without breaking the app.
- Keep local model downloads inside the app-managed data directory, validate download sources/checksums where possible, and make cancellation/cleanup predictable.
- Do not automatically modify BIOS, GPU drivers, Windows security settings, or system-wide Python installations.

## Recommended implementation sequence

### Phase 1 — Stabilize and establish a baseline
- Initialize and verify all Git submodules.
- Install dependencies and build both the web and desktop targets.
- Run the existing automated tests.
- Record current failures before changing code.

### Phase 2 — Introduce a provider-neutral generation layer
- Define a normalized task contract for image and video jobs.
- Move provider-specific submission, polling, cancellation, cost estimation, and result normalization behind adapters.
- Preserve MuAPI as the first working adapter so existing users are not broken.
- Add other providers only after validating their official API contracts, pricing, authentication, and supported model parameters.

### Phase 3 — Improve local generation
- Preserve sd.cpp for local image generation.
- Preserve Wan2GP for local/remote image and video generation.
- Add preflight checks for VRAM/RAM, disk space, Python environment, model availability, and GPU backend.
- Show estimated resource requirements and clear failure messages before starting a job.

### Phase 4 — Unify the product experience
- Define a canonical generation history and media library contract.
- Align the desktop and web experiences while retaining Electron-only capabilities where necessary.
- Make model capability metadata drive the controls instead of duplicating model-specific logic.

### Phase 5 — Production hardening
- Add durable job tracking, retries, cancellation, rate limits, usage accounting, and secure credential storage.
- Add integration tests with mocked provider responses and separate opt-in real-provider smoke tests.
- Build Windows installers and validate on the target Windows/GPU machine.

## Immediate next engineering task

Continue the provider-neutral generation service by validating the current adapter contract, then add environment-specific local adapters. Keep Electron IPC isolated from the web build, and do not expose local generation in the UI until model selection, input transfer, progress, and cancellation are wired end to end.


## Implementation progress on `ai-studio-ultimate/audit`

The first provider-abstraction slice has now been implemented on the audit branch:

- Added `packages/studio/src/generationProviders.js` with a provider registry, capability checks, a normalized generation result contract, and the first MuAPI adapter.
- Exported the module as `studio/generationProviders` from the workspace package.
- Routed the React Image Studio's text-to-image and image-to-image submissions through the provider registry.
- Routed the React Video Studio's text-to-video, image-to-video, and video-to-video submissions through the provider registry.
- Kept MuAPI selected explicitly as the active provider, preserving the existing API key and request implementation.
- Added `tests/generationProviders.test.mjs` covering default registration, invalid task/provider rejection, provider registration lifecycle, capability validation, and result normalization.

**Not yet verified:** these changes have not been built or executed in a local checkout. The automated tests have been authored but not run. No second cloud provider or local inference adapter is connected yet. The current UI still uses MuAPI; the new registry is the seam that enables subsequent provider adapters without replacing the existing payload logic.


### Follow-up correction

- Corrected normalized asset classification so video tasks are represented as video even when the returned URL has no file extension; also detect common video extensions with query strings.
- Expanded output extraction to include `output_data` forms and added regression coverage for extensionless video outputs and `.mp4` URLs with query parameters.
- GitHub Actions currently reports no workflow runs for this branch, so there is no remote CI result to claim. Tests remain authored but unexecuted in a checked-out runtime.
- Inspection confirmed that Electron exposes `window.localAI` through the preload bridge, while Wan2GP generation is accessed through `window.localAI.wan2gp`. The existing React Studio components do not yet call these bridges; local generation must be integrated deliberately rather than pretending it is already available in the web UI.


### Local provider adapter slice

- Added `packages/studio/src/electronLocalProvider.js`, a renderer-safe adapter that consumes only the narrow `window.localAI` preload bridge; it does not import Electron or Node modules.
- Registered the adapter automatically only when the Electron bridge identifies itself. Browser and SSR environments remain on the cloud provider path.
- Routed local text-to-image requests to the existing sd.cpp IPC handler and local text-to-video/image-to-video requests to the existing Wan2GP IPC handler.
- Added local model listing methods to the adapter and explicit validation for missing bridge, missing model selection, and missing image-to-video input.
- Image-to-video input is fetched in the renderer and transferred to Wan2GP through the existing upload IPC rather than exposing filesystem access to the web bundle.
- Exported the adapter from the Studio package and added unit coverage using mocked preload bridges for sd.cpp, Wan2GP, non-Electron registration, and missing bridge behavior.

**Scope limitation:** the adapter is now available in the Electron provider registry, but the visible Studio model picker and generation controls have not yet been extended to select local models. Existing cloud Studio controls continue using MuAPI until that UI work is completed. The adapter tests have not been executed in a local checkout; GitHub Actions has no configured workflow run for this branch. No claim of end-to-end local generation is made yet.


### Final handoff status — local adapter foundation

- Added progress event forwarding from the existing Electron `localAI.onProgress` bridge and an engine-aware cancellation method on the local provider.
- Added a provider-registry cancellation entry point (`cancelGeneration(providerId)`) so a future UI control can cancel the active local engine without importing Electron APIs.
- Tightened the Electron bridge contract and image input validation; the Wan2GP upload path transfers image bytes through the existing preload IPC.
- Added mocked unit coverage for local provider routing and progress event forwarding.

**Not complete / not production-ready:** the existing Image Studio and Video Studio still call MuAPI directly and do not yet expose a Local/Cloud selector, local model picker/download manager, or a cancel button wired to the new cancellation API. Therefore the new local adapter is registered in Electron but cannot yet be selected through the existing Studio screens. The web app remains cloud-based. The user-facing desktop flow, real GPU inference, model download state, Windows packaging, and end-to-end image/video results still require integration and validation.

**Verification status:** source files and commits were retrieved from the target branch for inspection. No repository checkout or executable build/test environment was available in this session, and no CI workflow run exists for this branch. Unit tests are present but unexecuted. Do not describe the project as finished or claim local generation has been proven until those checks pass.


### Local Generation Hub UI integration

- Added `packages/studio/src/components/LocalGenerationStudio.jsx` as a dedicated desktop local-generation screen.
- Added a new **Local Generation Hub** navigation entry to the standalone application shell, grouped under Images.
- The screen detects the existing Electron preload bridge and lists models from the actual sd.cpp or Wan2GP bridge rather than inventing a model list at runtime.
- Added local text-to-image (sd.cpp), text-to-video (Wan2GP), and image-to-video (Wan2GP) workflows through the registered `electron-local` provider.
- Added prompt and negative-prompt inputs, aspect-ratio selection, steps and seed controls, start-image upload for image-to-video, progress display, cancellation, result preview, and direct file opening.
- Added sd.cpp model download actions through the existing `window.localAI.downloadModel` IPC method. Wan2GP models remain dependent on the user's existing Wan2GP installation/configuration; this panel does not silently install Python environments or large model weights.
- Filtered the Wan2GP catalog by task type so image-to-video only presents video models marked as requiring a start image, and text-to-video excludes those models.
- Exported the new component from the Studio package root and package subpath.

**Current scope and limitations:** this is a first usable local-generation UI slice, not the full product completion. Cloud/local switching has not yet been embedded inside the existing cloud Image Studio and Video Studio screens; instead, local generation is exposed as a separate desktop navigation area. The current local image workflow targets sd.cpp. Wan2GP image-only workflows are not yet exposed in this panel. The current local media history is per-app-profile localStorage, not a cloud-synced or cross-device library. A model download queue/progress UI, hardware telemetry/preflight resource estimates, additional direct cloud-provider adapters, and creative multi-scene workflows remain future work.

**Verification:** source changes were committed to `ai-studio-ultimate/audit`. No local checkout, npm test run, Studio build, Electron build, Windows packaging, or GPU generation test was available during this session. Treat runtime behavior as unverified until those commands are run on a checked-out copy and tested in the Electron desktop app.
### Follow-up implementation — Wan2GP image models and model-state correction

- The local provider now routes text_to_image to sd.cpp for sd.cpp model IDs and to Wan2GP for catalog IDs beginning with wan2gp:. This exposes the existing Wan2GP FLUX.1 Dev and Qwen Image catalog entries without adding a new task type or inventing a backend endpoint.
- The Local Generation Hub now loads both sd.cpp and Wan2GP image catalogs for the image task. Video task filtering remains tied to the real Wan2GP catalog fields (type and needsImage).
- The provider reports Wan2GP text-to-image output as image media when the backend omits an explicit media type.
- The model manager now recognizes the actual sd.cpp state contract (state: downloaded | partial | not-downloaded) instead of relying only on boolean flags, and avoids showing a redundant download action for already-downloaded models.
- Added a mocked adapter test for Wan2GP text-to-image routing and image media normalization.

**Important remaining gaps:** the Cloud/Local selector is still a dedicated Local Generation Hub tab rather than an in-place toggle in the existing Image Studio and Video Studio. Wan2GP image weights are managed by Wan2GP itself and may download on first run; this app does not provide a separate Wan2GP weight-download queue. The current media history remains browser storage and is not a durable app-managed asset library. No hardware telemetry or VRAM estimate is shown because the current preload contract does not expose trustworthy GPU telemetry. No new cloud provider is claimed as integrated without a verified API contract.

**Verification status remains unchanged:** the branch source has been reviewed through GitHub, but there is no local repository checkout in this execution environment. The Node test suite, Studio build, Electron packaging, and real GPU inference have not been run. The new adapter test is added but unexecuted. Do not merge or treat this branch as production-ready until CI/build/runtime verification is completed on a checkout.
### Desktop integration and automated verification — 2026-12-18

The following items supersede earlier progress notes above where those notes describe the Cloud/Local selector, Wan2GP image generation, or verification as not yet implemented:

- Added an in-place Cloud/Local selector to both React Image Studio and Video Studio. Local mode is enabled only when the Electron preload bridge is present; web users remain on Cloud.
- Added local image model routing for both sd.cpp and the existing Wan2GP FLUX.1 Dev and Qwen Image entries.
- Added real engine preflight status using the existing preload APIs: sd.cpp binary readiness and Wan2GP quick configuration check.
- Added download progress display using the existing local model download event. Progress values are normalized from the bridge's 0–1 range.
- Added auxiliary file download controls for Z-Image models (text encoder and VAE), and generation is blocked until the main model and required auxiliary files are installed.
- Added a readiness gate so sd.cpp models cannot be launched before their weights are downloaded, and unavailable Wan2GP models cannot be launched.
- Added CI concurrency so newer pushes to this branch supersede older runs.

**Automated verification:** GitHub Actions run [#50197713301](https://github.com/ajnsjsjsjs/Open-Generative-AI/actions/runs/50197713301) completed successfully on commit `747e135b68ba3f1b56a7ab0386445a10111b9712`. `npm ci` succeeded, all 124 Node tests passed, and `npm run build:studio` compiled 72 files with Babel. This validates the repository tests and Studio package build on the GitHub runner.

**Still not verified / not complete:** no Windows Electron installer build, no execution on the user's Windows machine, no real RTX GPU generation smoke test, and no performance/VRAM benchmark have been performed. The current media history is still localStorage rather than a durable app-managed media library. No hardware telemetry is exposed because the existing preload contract does not provide reliable GPU/VRAM readings. No additional direct cloud provider or multi-scene creative workflow is claimed. These remain follow-up work; passing CI does not prove end-to-end GPU generation.

**Branch safety:** all changes remain on `ai-studio-ultimate/audit`. The `main` branch was not modified and no pull request or merge was created.
### Packaged Electron runtime verification and local image hardening — 2026-12-18

A follow-up inspection traced the actual desktop entry point: electron/main.js loads dist/index.html, which is built from src/main.js and the vanilla-JavaScript components under src/components. The React StandaloneShell under the Next.js web app is a separate frontend; it is not the UI mounted by the packaged Electron main process. This distinction is important when validating desktop features.

The packaged Electron UI already had native Cloud/Local source toggles in its vanilla Image Studio and Video Studio. The desktop hardening changes in this branch now:

- In the native Image Studio, refresh the real sd.cpp and Wan2GP model status before entering local mode.
- Prevent local image-to-image from being presented as supported. When switching to local image generation, clear any cloud reference-image workflow and hide the reference-image picker; local image mode is text-to-image only for the current engines.
- Show local model readiness in the image model picker and prevent selecting models that are unavailable, not downloaded, or missing required Z-Image auxiliary files.
- Re-check model readiness immediately before local generation so stale UI state cannot bypass the download/configuration check.
- In the native Video Studio, fail closed when Wan2GP model status cannot be read; do not attempt generation using an unverified model.
- Preserve existing progress and cancellation controls in the native desktop studios.

**Latest automated verification:** GitHub Actions run [#50198210737](https://github.com/ajnsjsjsjs/Open-Generative-AI/actions/runs/50198210737) completed successfully on commit `9661b4042ccd5a33a1443517167063e3e6e7c539`. The job completed dependency installation, all 124 Node tests, the Studio package build, and the Electron Vite renderer build.

**Still not verified:** Windows installer packaging, execution on the user's Windows desktop, real inference through the user's RTX 5060 Ti, and real-world memory/VRAM/performance behavior. CI validates source tests and renderer compilation, not actual GPU generation. Hardware telemetry is still not implemented; the app does not invent VRAM estimates. Durable app-managed media library, additional cloud providers, and multi-scene creative workflows also remain outstanding.

**Frontend clarification:** the Local Generation Hub and React Cloud/Local controls under packages/studio are part of the separate React/Next frontend. The packaged Electron desktop currently mounts the native src/components studios described above. Do not assume the React hub is the desktop entry point.