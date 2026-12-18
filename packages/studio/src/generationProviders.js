/**
 * Provider-neutral generation service.
 *
 * This module deliberately keeps provider transport details behind adapters.
 * The first adapter delegates to the existing MuAPI implementation, preserving
 * the current request payload builders and polling behavior.
 */

import {
  generateImage,
  generateI2I,
  generateVideo,
  generateI2V,
  processV2V,
} from './muapi.js';
import { registerElectronLocalProvider } from './electronLocalProvider.js';

const TASK_METHODS = Object.freeze({
  text_to_image: 'generateImage',
  image_to_image: 'generateI2I',
  text_to_video: 'generateVideo',
  image_to_video: 'generateI2V',
  video_to_video: 'processV2V',
});

const providers = new Map();

function assertTaskType(taskType) {
  if (!Object.hasOwn(TASK_METHODS, taskType)) {
    throw new Error(`Unsupported generation task type: ${taskType}`);
  }
}

export function normalizeAssets(result, taskType) {
  const candidates = [
    ...(Array.isArray(result?.images) ? result.images : []),
    ...(Array.isArray(result?.outputs) ? result.outputs : []),
    ...(Array.isArray(result?.output_data) ? result.output_data : []),
    result?.url,
    result?.output?.url,
    result?.video_url,
    result?.output_data?.url,
  ];

  const assets = [];
  const seen = new Set();
  const taskMediaType = taskType?.includes('video') ? 'video' : 'image';
  for (const candidate of candidates) {
    const url = typeof candidate === 'string'
      ? candidate
      : candidate && typeof candidate.url === 'string'
        ? candidate.url
        : null;
    if (url && !seen.has(url)) {
      seen.add(url);
      const extensionIsVideo = /\.(mp4|webm|mov)(?:$|\?)/i.test(url);
      assets.push({ url, type: taskMediaType === 'video' || extensionIsVideo ? 'video' : 'image' });
    }
  }
  return assets;
}

export function createMuApiProvider() {
  return Object.freeze({
    id: 'muapi',
    name: 'MuAPI',
    capabilities: Object.freeze(Object.keys(TASK_METHODS)),
    async generate({ taskType, params, credentials }) {
      assertTaskType(taskType);
      const methodName = TASK_METHODS[taskType];
      const method = {
        generateImage,
        generateI2I,
        generateVideo,
        generateI2V,
        processV2V,
      }[methodName];
      const apiKey = credentials?.apiKey ?? params.apiKey;
      if (typeof apiKey !== 'string' || !apiKey.trim()) {
        throw new Error('MuAPI requires an API key.');
      }
      const result = await method(apiKey, params);
      return {
        provider: 'muapi',
        taskType,
        requestId: result?.request_id ?? result?.id ?? null,
        assets: normalizeAssets(result, taskType),
        raw: result,
      };
    },
  });
}

export function registerGenerationProvider(provider, { replace = false } = {}) {
  if (!provider || typeof provider.id !== 'string' || !provider.id.trim()) {
    throw new TypeError('A provider must have a non-empty string id.');
  }
  if (typeof provider.generate !== 'function') {
    throw new TypeError(`Provider "${provider.id}" must implement generate().`);
  }
  if (providers.has(provider.id) && !replace) {
    throw new Error(`Generation provider already registered: ${provider.id}`);
  }
  providers.set(provider.id, provider);
  return () => {
    if (providers.get(provider.id) === provider) providers.delete(provider.id);
  };
}

export async function cancelGeneration(providerId = 'electron-local') {
  const provider = providers.get(providerId);
  if (!provider) throw new Error(`Generation provider is not registered: ${providerId}`);
  if (typeof provider.cancel !== 'function') {
    throw new Error(`Provider "${providerId}" does not support cancellation.`);
  }
  return provider.cancel();
}

export function getGenerationProviders() {
  return [...providers.values()].map(({ id, name, capabilities = [] }) => ({
    id,
    name: name || id,
    capabilities: [...capabilities],
  }));
}

export async function generateWithProvider({
  providerId = 'muapi',
  taskType,
  params = {},
  credentials = {},
  onProgress,
} = {}) {
  assertTaskType(taskType);
  if (!params || typeof params !== 'object' || Array.isArray(params)) {
    throw new TypeError('Generation params must be an object.');
  }
  const provider = providers.get(providerId);
  if (!provider) {
    throw new Error(`Generation provider is not registered: ${providerId}`);
  }
  if (Array.isArray(provider.capabilities) && !provider.capabilities.includes(taskType)) {
    throw new Error(`Provider "${providerId}" does not support task type "${taskType}".`);
  }
  onProgress?.({ phase: 'submitted', provider: providerId, taskType });
  const result = await provider.generate({ taskType, params, credentials, onProgress });
  if (!result || typeof result !== 'object') {
    throw new Error(`Provider "${providerId}" returned an invalid generation result.`);
  }
  return {
    provider: result.provider || providerId,
    taskType,
    requestId: result.requestId ?? result.request_id ?? result.id ?? null,
    assets: Array.isArray(result.assets) ? result.assets : normalizeAssets(result, taskType),
    raw: result.raw ?? result,
  };
}

// Register the existing implementation as the default provider. Other
// providers can be registered without changing the studio components' contract.
registerGenerationProvider(createMuApiProvider());
// The adapter registers itself only inside Electron; browser/SSR builds remain cloud-only.
registerElectronLocalProvider(registerGenerationProvider);
