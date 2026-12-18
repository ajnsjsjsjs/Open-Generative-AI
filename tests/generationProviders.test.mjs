import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateWithProvider,
  getGenerationProviders,
  registerGenerationProvider,
  normalizeAssets,
} from '../packages/studio/src/generationProviders.js';
import { createElectronLocalProvider, registerElectronLocalProvider } from '../packages/studio/src/electronLocalProvider.js';

test('the existing MuAPI adapter is registered by default', () => {
  const providers = getGenerationProviders();
  assert.ok(providers.some((provider) => provider.id === 'muapi'));
  assert.deepEqual(
    providers.find((provider) => provider.id === 'muapi').capabilities,
    ['text_to_image', 'image_to_image', 'text_to_video', 'image_to_video', 'video_to_video'],
  );
});

test('rejects unknown task types before invoking a provider', async () => {
  await assert.rejects(
    generateWithProvider({ taskType: 'text_to_3d', params: {} }),
    /Unsupported generation task type/,
  );
});

test('rejects unregistered providers', async () => {
  await assert.rejects(
    generateWithProvider({ providerId: 'not-installed', taskType: 'text_to_image', params: {} }),
    /provider is not registered/,
  );
});

test('registers, invokes, normalizes, and unregisters a provider', async () => {
  const provider = {
    id: 'test-provider',
    name: 'Test Provider',
    capabilities: ['text_to_image'],
    async generate({ taskType, params }) {
      assert.equal(taskType, 'text_to_image');
      assert.equal(params.prompt, 'a red fox');
      return { requestId: 'job-123', assets: [{ url: 'https://cdn.example/image.png', type: 'image' }] };
    },
  };
  const unregister = registerGenerationProvider(provider);
  try {
    const progress = [];
    const result = await generateWithProvider({
      providerId: 'test-provider',
      taskType: 'text_to_image',
      params: { prompt: 'a red fox' },
      onProgress: (event) => progress.push(event),
    });
    assert.equal(result.provider, 'test-provider');
    assert.equal(result.requestId, 'job-123');
    assert.deepEqual(result.assets, [{ url: 'https://cdn.example/image.png', type: 'image' }]);
    assert.equal(progress[0].phase, 'submitted');
  } finally {
    unregister();
  }
  await assert.rejects(
    generateWithProvider({ providerId: 'test-provider', taskType: 'text_to_image', params: {} }),
    /provider is not registered/,
  );
});

test('rejects unsupported provider capabilities', async () => {
  const unregister = registerGenerationProvider({
    id: 'image-only-test',
    capabilities: ['text_to_image'],
    async generate() { throw new Error('must not be called'); },
  });
  try {
    await assert.rejects(
      generateWithProvider({ providerId: 'image-only-test', taskType: 'text_to_video', params: {} }),
      /does not support task type/,
    );
  } finally {
    unregister();
  }
});

test('normalizes video task outputs and video URL extensions', () => {
  assert.deepEqual(
    normalizeAssets({ url: 'https://cdn.example/render' }, 'text_to_video'),
    [{ url: 'https://cdn.example/render', type: 'video' }],
  );
  assert.deepEqual(
    normalizeAssets({ outputs: ['https://cdn.example/clip.mp4?token=abc'] }, 'text_to_image'),
    [{ url: 'https://cdn.example/clip.mp4?token=abc', type: 'video' }],
  );
});

test('Electron local provider routes text-to-image to sd.cpp', async () => {
  const calls = [];
  const bridge = {
    isElectron: true,
    async cancelGeneration() { return { ok: true }; },
    onProgress() { return () => {}; },
    async generate(params) { calls.push(params); return { url: 'data:image/png;base64,abc', seed: 7 }; },
    wan2gp: { async cancelGeneration() { return { ok: true }; }, async uploadFile() { return { url: 'file:///input.png' }; }, async generate() { throw new Error('wrong engine'); }, async listModels() { return []; } },
  };
  const provider = createElectronLocalProvider(bridge);
  const result = await provider.generate({
    taskType: 'text_to_image',
    params: { localModelId: 'dreamshaper-8', prompt: 'cinematic portrait', aspect_ratio: '4:3' },
  });
  assert.equal(calls[0].model, 'dreamshaper-8');
  assert.equal(calls[0].prompt, 'cinematic portrait');
  assert.equal(result.assets[0].type, 'image');
});

test('Electron local provider routes Wan2GP image models to Wan2GP and reports image media', async () => {
  const calls = [];
  const bridge = {
    isElectron: true,
    async cancelGeneration() { return { ok: true }; },
    onProgress() { return () => {}; },
    async generate() { throw new Error('wrong engine'); },
    wan2gp: {
      async cancelGeneration() { return { ok: true }; },
      async uploadFile() { return { url: 'file:///input.png' }; },
      async generate(params) { calls.push(params); return { url: 'file:///local/image.png', mediaType: 'image' }; },
      async listModels() { return []; },
    },
  };
  const provider = createElectronLocalProvider(bridge);
  const result = await provider.generate({
    taskType: 'text_to_image',
    params: { localModelId: 'wan2gp:flux-dev', prompt: 'a detailed product photograph' },
  });
  assert.equal(calls[0].model, 'wan2gp:flux-dev');
  assert.equal(calls[0].prompt, 'a detailed product photograph');
  assert.equal(result.assets[0].type, 'image');
});

test('Electron local provider routes text-to-video to Wan2GP', async () => {
  const calls = [];
  const bridge = {
    isElectron: true,
    async cancelGeneration() { return { ok: true }; },
    onProgress() { return () => {}; },
    async generate() { throw new Error('wrong engine'); },
    wan2gp: {
      async cancelGeneration() { return { ok: true }; },
      async uploadFile() { return { url: 'file:///input.png' }; },
      async generate(params) { calls.push(params); return { url: 'file:///local/render.mp4', seed: 12 }; },
      async listModels() { return []; },
    },
  };
  const provider = createElectronLocalProvider(bridge);
  const result = await provider.generate({
    taskType: 'text_to_video',
    params: { localModelId: 'wan2gp:wan21-t2v-1.3b', prompt: 'a drone flying over a forest' },
  });
  assert.equal(calls[0].model, 'wan2gp:wan21-t2v-1.3b');
  assert.equal(result.assets[0].type, 'video');
});

test('local provider registration is a no-op outside Electron', () => {
  let called = false;
  const unregister = registerElectronLocalProvider(() => { called = true; }, undefined);
  assert.equal(called, false);
  assert.equal(typeof unregister, 'function');
});

test('local provider rejects a missing Electron bridge', () => {
  assert.throws(() => createElectronLocalProvider(null), /Electron desktop app/);
});

test('local provider forwards progress and routes cancellation to the active engine', async () => {
  let progressHandler;
  let cancelled = false;
  const bridge = {
    isElectron: true,
    onProgress(callback) { progressHandler = callback; return () => { progressHandler = null; }; },
    async cancelGeneration() { cancelled = true; return { ok: true }; },
    async generate() {
      progressHandler?.({ status: 'generating', progress: 0.5 });
      return { url: 'data:image/png;base64,abc' };
    },
    wan2gp: {
      async generate() { throw new Error('wrong engine'); },
      async cancelGeneration() { return { ok: true }; },
      async uploadFile() { return { url: 'file:///input.png' }; },
      async listModels() { return []; },
    },
  };
  const provider = createElectronLocalProvider(bridge);
  const events = [];
  const result = await provider.generate({
    taskType: 'text_to_image',
    params: { model: 'dreamshaper-8', prompt: 'test' },
    onProgress: (event) => events.push(event),
  });
  assert.equal(result.assets[0].type, 'image');
  assert.ok(events.some((event) => event.progress === 0.5));
  assert.equal(progressHandler, null);
  await provider.cancel();
  assert.equal(cancelled, false);
});


test('Electron local provider transfers an image and routes image-to-video to Wan2GP', async () => {
  const originalFetch = globalThis.fetch;
  const uploads = [];
  const calls = [];
  globalThis.fetch = async () => new Response(new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }));
  try {
    const bridge = {
      isElectron: true,
      onProgress() { return () => {}; },
      async cancelGeneration() { return { ok: true }; },
      async generate() { throw new Error('wrong engine'); },
      wan2gp: {
        async cancelGeneration() { return { ok: true }; },
        async listModels() { return []; },
        async uploadFile(payload) { uploads.push(payload); return { path: '/tmp/studio-input.png' }; },
        async generate(params) { calls.push(params); return { url: 'file:///local/i2v.mp4' }; },
      },
    };
    const provider = createElectronLocalProvider(bridge);
    const result = await provider.generate({
      taskType: 'image_to_video',
      params: {
        localModelId: 'wan2gp:wan22-i2v',
        prompt: 'A cinematic camera move',
        image_url: 'blob:local-start-frame',
      },
    });
    assert.equal(uploads.length, 1);
    assert.equal(uploads[0].type, 'image/png');
    assert.ok(uploads[0].bytes instanceof Uint8Array);
    assert.equal(calls[0].image, '/tmp/studio-input.png');
    assert.equal(result.assets[0].type, 'video');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
