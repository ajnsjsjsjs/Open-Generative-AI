import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateWithProvider,
  getGenerationProviders,
  registerGenerationProvider,
  normalizeAssets,
} from '../packages/studio/src/generationProviders.js';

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
