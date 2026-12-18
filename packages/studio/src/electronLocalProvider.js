/**
 * Electron-only local generation adapter.
 * Uses only the narrow contextBridge API; no Node or Electron imports.
 */
const LOCAL_TASKS = Object.freeze({
  text_to_image: 'auto',
  text_to_video: 'wan2gp',
  image_to_video: 'wan2gp',
});

function requireBridge(bridge) {
  if (!bridge || bridge.isElectron !== true ||
      typeof bridge.generate !== 'function' ||
      typeof bridge.cancelGeneration !== 'function' ||
      typeof bridge.onProgress !== 'function' ||
      !bridge.wan2gp ||
      typeof bridge.wan2gp.generate !== 'function' ||
      typeof bridge.wan2gp.cancelGeneration !== 'function' ||
      typeof bridge.wan2gp.uploadFile !== 'function') {
    throw new Error('Local generation is available only in the supported Electron desktop app.');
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
  if (!blob.type.startsWith('image/')) throw new Error('The image-to-video input is not an image.');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const extension = blob.type === 'image/jpeg' ? '.jpg'
    : blob.type === 'image/webp' ? '.webp' : '.png';
  const saved = await bridge.wan2gp.uploadFile({
    name: `studio-input${extension}`,
    type: blob.type,
    bytes,
  });
  const input = saved?.url || saved?.path;
  if (!input) throw new Error('Wan2GP could not store the input image.');
  return input;
}

export function createElectronLocalProvider(bridge) {
  requireBridge(bridge);
  let activeTask = null;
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
    async cancel() {
      if (activeTask === 'sd') return bridge.cancelGeneration();
      if (activeTask === 'wan2gp') return bridge.wan2gp.cancelGeneration();
      return { ok: true, idle: true };
    },
    async generate({ taskType, params = {}, onProgress }) {
      const configuredEngine = LOCAL_TASKS[taskType];
      if (!configuredEngine) throw new Error(`Unsupported local task type: ${taskType}`);
      if (activeTask) throw new Error('A local generation is already running.');
      const model = params.localModelId || params.model;
      if (typeof model !== 'string' || !model.trim()) {
        throw new Error('Choose a local model before generating.');
      }
      const engine = taskType === 'text_to_image' && model.startsWith('wan2gp:') ? 'wan2gp' : configuredEngine === 'auto' ? 'sd' : configuredEngine;
      const progressListener = (event) => {
        onProgress?.({
          ...event,
          provider: 'electron-local',
          taskType,
          phase: event?.status || event?.phase || 'running',
        });
      };
      const unsubscribe = bridge.onProgress(progressListener);
      activeTask = engine;
      try {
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
        if (!result?.url) throw new Error('The local engine completed without returning a media URL.');
        onProgress?.({ phase: 'completed', status: 'done', progress: 1, provider: 'electron-local', taskType });
        return {
          provider: 'electron-local',
          taskType,
          requestId: null,
          assets: [{ url: result.url, type: engine === 'sd' ? 'image' : (result.mediaType || (taskType === 'text_to_image' ? 'image' : 'video')) }],
          raw: result,
        };
      } finally {
        activeTask = null;
        unsubscribe?.();
      }
    },
  });
}

export function registerElectronLocalProvider(register, bridge = globalThis.window?.localAI) {
  if (!bridge || bridge.isElectron !== true) return () => {};
  return register(createElectronLocalProvider(bridge), { replace: true });
}
