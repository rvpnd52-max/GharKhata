import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createGeminiClient,
  createGeminiV1BetaClient,
  DEFAULT_GEMINI_MODEL,
  mapGeminiError,
  PRODUCTION_GEMINI_LOCATION,
  PRODUCTION_GEMINI_PROJECT_ID,
  resolveGeminiBackendConfig,
} from '../server/geminiConfig.ts';

test('production selects Enterprise ADC with zero API key usage even if GEMINI_API_KEY is present', () => {
  const cfg = resolveGeminiBackendConfig({
    isProdBackend: true,
    googleCloudProject: PRODUCTION_GEMINI_PROJECT_ID,
    googleCloudLocation: PRODUCTION_GEMINI_LOCATION,
    useEnterpriseFlag: 'true',
    geminiApiKey: 'should-never-be-used-in-prod',
  });
  assert.equal(cfg.mode, 'enterprise_adc');
  assert.equal(cfg.configured, true);
  assert.equal(cfg.enterprise, true);
  assert.equal(cfg.project, 'gharkhata-production-f8d3b');
  assert.equal(cfg.location, 'global');
  assert.equal(cfg.apiKey, undefined);
  assert.equal(cfg.model, DEFAULT_GEMINI_MODEL);
  assert.equal(cfg.ignoredApiKeyInProd, true);
  assert.ok(cfg.warning?.includes('Ignoring GEMINI_API_KEY'));
});

test('production fails closed when Enterprise flag, project ID, or location is missing or wrong', () => {
  const missingFlag = resolveGeminiBackendConfig({
    isProdBackend: true,
    googleCloudProject: PRODUCTION_GEMINI_PROJECT_ID,
    googleCloudLocation: 'global',
    useEnterpriseFlag: '',
  });
  assert.equal(missingFlag.configured, false);
  assert.equal(missingFlag.mode, 'enterprise_adc');

  const disabledFlag = resolveGeminiBackendConfig({
    isProdBackend: true,
    googleCloudProject: PRODUCTION_GEMINI_PROJECT_ID,
    googleCloudLocation: 'global',
    useEnterpriseFlag: 'false',
    geminiApiKey: 'AIzaShouldNotFallback',
  });
  assert.equal(disabledFlag.configured, false);
  assert.equal(disabledFlag.apiKey, undefined);

  const wrongProj = resolveGeminiBackendConfig({
    isProdBackend: true,
    googleCloudProject: 'jittery-cascade-jlhpf',
    googleCloudLocation: 'global',
    useEnterpriseFlag: 'true',
  });
  assert.equal(wrongProj.configured, false);
  assert.equal(wrongProj.project, '');

  const badLocation = resolveGeminiBackendConfig({
    isProdBackend: true,
    googleCloudProject: PRODUCTION_GEMINI_PROJECT_ID,
    googleCloudLocation: 'INVALID LOCATION!',
    useEnterpriseFlag: 'true',
  });
  assert.equal(badLocation.configured, false);
});

test('development stays strictly isolated on Developer API key mode and trims whitespace', () => {
  const devCfg = resolveGeminiBackendConfig({
    isProdBackend: false,
    googleCloudProject: 'ignored-in-dev',
    useEnterpriseFlag: 'true',
    geminiApiKey: '  dev_key_placeholder_for_test  \n',
    geminiModel: 'gemini-3.5-flash-lite',
  });
  assert.equal(devCfg.mode, 'developer_api_key');
  assert.equal(devCfg.configured, true);
  assert.equal(devCfg.enterprise, false);
  assert.equal(devCfg.apiKey, 'dev_key_placeholder_for_test');
  assert.equal(devCfg.model, 'gemini-3.5-flash-lite');

  const devUnset = resolveGeminiBackendConfig({
    isProdBackend: false,
    geminiApiKey: '   ',
  });
  assert.equal(devUnset.configured, false);
  assert.equal(createGeminiClient(devUnset), null);
});

test('createGeminiClient initializes @google/genai 2.32.0 Enterprise ADC client without any API key', () => {
  const cfg = resolveGeminiBackendConfig({
    isProdBackend: true,
    googleCloudProject: PRODUCTION_GEMINI_PROJECT_ID,
    googleCloudLocation: 'global',
    useEnterpriseFlag: 'true',
  });
  const client = createGeminiClient(cfg);
  assert.ok(client);
  assert.equal(typeof client.interactions?.create, 'function');
  assert.equal((client as unknown as { vertexai?: boolean }).vertexai, true);
  assert.equal((client as unknown as { apiKey?: string }).apiKey, undefined);
});

test('mapGeminiError classifies 401, 402, 403, 429, 404, and generic failures without leaking internals', () => {
  const e402 = mapGeminiError(
    { status: 402, message: '402 Your prepayment credits are depleted. Go to https://aistudio.google.com/billing' },
    'fallback'
  );
  assert.equal(e402.httpStatus, 402);
  assert.equal(e402.errorCode, 'AI_BILLING_REQUIRED');
  assert.ok(!e402.message.includes('aistudio.google.com'));

  const e429 = mapGeminiError({ status: 429, message: 'RESOURCE_EXHAUSTED secret=abc' }, 'fallback');
  assert.equal(e429.httpStatus, 429);
  assert.equal(e429.errorCode, 'AI_QUOTA_EXCEEDED');
  assert.ok(!e429.message.includes('secret=abc'));

  const e401 = mapGeminiError(new Error('401 UNAUTHENTICATED ACCESS_TOKEN_TYPE_UNSUPPORTED'), 'fallback');
  assert.equal(e401.httpStatus, 503);
  assert.equal(e401.errorCode, 'AI_AUTH_ERROR');
  assert.ok(!e401.message.includes('Settings > Secrets'));

  const e403 = mapGeminiError(new Error('403 PERMISSION_DENIED'), 'fallback');
  assert.equal(e403.httpStatus, 503);
  assert.equal(e403.errorCode, 'AI_PERMISSION_DENIED');

  const e404 = mapGeminiError({ status: 404, message: 'Model not found' }, 'fallback');
  assert.equal(e404.httpStatus, 503);
  assert.equal(e404.errorCode, 'AI_MODEL_UNAVAILABLE');

  const eOther = mapGeminiError(new Error('network blip with ₹50000 note'), 'Safe fallback');
  assert.equal(eOther.httpStatus, 502);
  assert.equal(eOther.errorCode, 'AI_UPSTREAM_ERROR');
  assert.equal(eOther.message, 'Safe fallback');
  assert.ok(!eOther.message.includes('50000'));
});

test('createGeminiV1BetaClient uses v1beta in dev and Enterprise ADC without apiKey in prod', () => {
  const devCfg = resolveGeminiBackendConfig({
    isProdBackend: false,
    geminiApiKey: 'dev_test_key_placeholder',
  });
  const devClient = createGeminiV1BetaClient(devCfg);
  assert.ok(devClient);
  assert.equal(typeof devClient.decisions?.create, 'function');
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
  assert.equal((prodClient as unknown as { vertexai?: boolean }).vertexai, true);
  assert.equal((prodClient as unknown as { apiKey?: string }).apiKey, undefined);

  const unsetCfg = resolveGeminiBackendConfig({
    isProdBackend: false,
    geminiApiKey: '',
  });
  assert.equal(createGeminiV1BetaClient(unsetCfg), null);
});
