/**
 * Electron-only local generation adapter.
 *
 * This module talks exclusively to the narrow contextBridge API exposed by
 * electron/preload.js. It does not import Electron or Node APIs and is safe to
 * import from the shared Studio bundle; registration happens only when the
 * preload bridge is present.
 */
const LOCAL_TASKS = Object.freeze({
  text_to_image: 'sd',
  text_to_video: 'wan2gp',
  image_to_video: 'wan2gp',
});

function requireBridge(bridge) {
  if (!bridge || bridge.isElectron !== true ||
      typeof bridge.generate !== 'function' ||
      !bridge.wan2gp || typeof bridge.wan2gp.generate !== 'function') {
    throw new Error('Local generation is available only in the Electron desktop app.');
  }
}

async function prepareWanImage(bridge, source) {
  if (!source) return undefined;
  if (typeof source !== 'string') {
    throw new TypeError('Local image-to-video expects an image URL or data URL.');
  }
  const response = await fetch(source);
  if (!response.ok) throw new Error(`Could not read the input image: HTTP ${response.status}`);
  const blob = await response.blob();
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const extension = blob.type === 'image/jpeg' ? '.jpg'
    : blob.type === 'image/webp' ? '.webp' : '.png';
  const saved = await bridge.wan2gp.uploadFile({
    name: `studio-input${extension}`,
    type: blob.type || 'image/png',
    bytes,
  });
  return saved?.url || saved?.path;
}

export function createElectronLocalProvider(bridge) {
  requireBridge(bridge);
  return Object.freeze({
    id: 'electron-local',
    name: 'Local (Electron)',
    capabilities: Object.freeze(Object.keys(LOCAL_TASKS)),
    async listModels(taskType) {
      if (taskType === 'text_to_image') return bridge.listModels();
      if (taskType === 'text_to_video' || taskType === 'image_to_video') {
        return bridge.wan2gp.listModels();
      }
      throw new Error(`Unsupported local task type: ${taskType}`);
    },
    async generate({ taskType, params = {}, onProgress }) {
      const engine = LOCAL_TASKS[taskType];
      if (!engine) throw new Error(`Unsupported local task type: ${taskType}`);
      const model = params.localModelId || params.model;
      if (typeof model !== 'string' || !model.trim()) {
        throw new Error('Choose a local model before generating.');
      }
      const common = {
        model,
        prompt: params.prompt || '',
        negative_prompt: params.negative_prompt || '',
        aspect_ratio: params.aspect_ratio || '1:1',
        seed: params.seed ?? -1,
        steps: params.steps,
      };
      let result;
      if (engine === 'sd') {
        result = await bridge.generate(common);
      } else {
        const imageSource = params.image_url || params.imageUrl || params.image;
        const image = taskType === 'image_to_video'
          ? await prepareWanImage(bridge, imageSource)
          : undefined;
        if (taskType === 'image_to_video' && !image) {
          throw new Error('Image-to-video requires a start image.');
        }
        result = await bridge.wan2gp.generate({
          ...common,
          image,
          video_length: params.video_length,
          duration: params.duration,
        });
      }
      onProgress?.({ phase: 'completed', provider: 'electron-local', taskType });
      if (!result?.url) throw new Error('The local engine completed without returning a media URL.');
      return {
        provider: 'electron-local',
        taskType,
        requestId: null,
        assets: [{ url: result.url, type: engine === 'sd' ? 'image' : 'video' }],
        raw: result,
      };
    },
  });
}

export function registerElectronLocalProvider(register, bridge = globalThis.window?.localAI) {
  if (!bridge || bridge.isElectron !== true) return () => {};
  return register(createElectronLocalProvider(bridge), { replace: true });
}
