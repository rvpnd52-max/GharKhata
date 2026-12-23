import assert from 'node:assert/strict';
import test from 'node:test';
import { Modality } from '@google/genai';
import {
  createGeminiV1BetaClient,
  PRODUCTION_GEMINI_PROJECT_ID,
  resolveGeminiBackendConfig,
} from '../server/geminiConfig.ts';
import {
  buildLiveTranslateConfig,
  isValidPresetVoice,
  isValidTargetLanguageCode,
  LIVE_TRANSLATE_MODEL,
  SUPPORTED_TRANSLATE_LANGUAGES,
} from '../server/liveTranslate.ts';

test('live translation language and voice allowlists validate safely', () => {
  assert.equal(LIVE_TRANSLATE_MODEL, 'gemini-4-live-translate');
  assert.ok(SUPPORTED_TRANSLATE_LANGUAGES.length >= 15);
  assert.equal(isValidTargetLanguageCode('hi'), true);
  assert.equal(isValidTargetLanguageCode('en'), true);
  assert.equal(isValidTargetLanguageCode('xx-invalid'), false);
  assert.equal(isValidTargetLanguageCode(''), false);

  assert.equal(isValidPresetVoice('Kore'), true);
  assert.equal(isValidPresetVoice('Puck'), true);
  assert.equal(isValidPresetVoice('CustomUnlistedVoice'), false);
  assert.equal(isValidPresetVoice(''), false);
});

test('buildLiveTranslateConfig emits audio-only config without tools or thinkingConfig', () => {
  const defaultVoiceCfg = buildLiveTranslateConfig({
    targetLanguageCode: 'en',
    echoTargetLanguage: false,
  });

  assert.deepEqual(defaultVoiceCfg.responseModalities, [Modality.AUDIO]);
  assert.deepEqual(defaultVoiceCfg.inputAudioTranscription, {});
  assert.deepEqual(defaultVoiceCfg.outputAudioTranscription, {});
  assert.deepEqual(defaultVoiceCfg.translationConfig, {
    targetLanguageCode: 'en',
    echoTargetLanguage: false,
  });
  assert.equal('speechConfig' in defaultVoiceCfg, false);
  assert.equal('tools' in defaultVoiceCfg, false);
  assert.equal('thinkingConfig' in defaultVoiceCfg, false);

  const presetVoiceCfg = buildLiveTranslateConfig({
    targetLanguageCode: 'hi',
    echoTargetLanguage: true,
    voiceName: 'Kore',
  });
  assert.deepEqual(presetVoiceCfg.translationConfig, {
    targetLanguageCode: 'hi',
    echoTargetLanguage: true,
  });
  assert.deepEqual(presetVoiceCfg.speechConfig, {
    voiceConfig: {
      prebuiltVoiceConfig: {
        voiceName: 'Kore',
      },
    },
  });
  assert.equal('tools' in presetVoiceCfg, false);
  assert.equal('thinkingConfig' in presetVoiceCfg, false);
});

test('createGeminiV1BetaClient uses v1beta in dev and Enterprise ADC without apiKey in prod', () => {
  const devCfg = resolveGeminiBackendConfig({
    isProdBackend: false,
    geminiApiKey: 'dev_test_key_placeholder',
  });
  const devClient = createGeminiV1BetaClient(devCfg);
  assert.ok(devClient);
  assert.equal(typeof devClient.decisions?.create, 'function');
  assert.equal(typeof devClient.live?.connect, 'function');
  assert.equal((devClient as unknown as { vertexai?: boolean }).vertexai, false);

  const prodCfg = resolveGeminiBackendConfig({
    isProdBackend: true,
    googleCloudProject: PRODUCTION_GEMINI_PROJECT_ID,
    googleCloudLocation: 'global',
    useEnterpriseFlag: 'true',
    geminiApiKey: 'must-be-ignored',
  });
  const prodClient = createGeminiV1BetaClient(prodCfg);
  assert.ok(prodClient);
  assert.equal(typeof prodClient.decisions?.create, 'function');
  assert.equal(typeof prodClient.live?.connect, 'function');
  assert.equal((prodClient as unknown as { vertexai?: boolean }).vertexai, true);
  assert.equal((prodClient as unknown as { apiKey?: string }).apiKey, undefined);

  const unsetCfg = resolveGeminiBackendConfig({
    isProdBackend: false,
    geminiApiKey: '',
  });
  assert.equal(createGeminiV1BetaClient(unsetCfg), null);
});
