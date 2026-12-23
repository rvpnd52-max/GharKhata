import type { GoogleGenAI, LiveServerMessage } from '@google/genai';
import { Modality } from '@google/genai';
import type { IncomingMessage, Server } from 'http';
import { WebSocket, WebSocketServer } from 'ws';
import { mapGeminiError } from './geminiConfig.ts';

export const LIVE_TRANSLATE_MODEL = 'gemini-4-live-translate';
export const LIVE_TRANSLATE_WS_PATH = '/api/ws/live-translate';

export const PRESET_TRANSLATE_VOICES = [
  'Kore',
  'Puck',
  'Zephyr',
  'Charon',
  'Fenrir',
] as const;

export const SUPPORTED_TRANSLATE_LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'hi', label: 'Hindi' },
  { code: 'mr', label: 'Marathi' },
  { code: 'ta', label: 'Tamil' },
  { code: 'te', label: 'Telugu' },
  { code: 'bn', label: 'Bengali' },
  { code: 'gu', label: 'Gujarati' },
  { code: 'kn', label: 'Kannada' },
  { code: 'ml', label: 'Malayalam' },
  { code: 'pa', label: 'Punjabi' },
  { code: 'ur', label: 'Urdu' },
  { code: 'es', label: 'Spanish' },
  { code: 'fr', label: 'French' },
  { code: 'de', label: 'German' },
  { code: 'ar', label: 'Arabic' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'ja', label: 'Japanese' },
  { code: 'ko', label: 'Korean' },
  { code: 'zh', label: 'Mandarin Chinese' },
] as const;

const ALLOWED_LANG_CODES = new Set<string>(SUPPORTED_TRANSLATE_LANGUAGES.map((l) => l.code));
const ALLOWED_VOICE_NAMES = new Set<string>(PRESET_TRANSLATE_VOICES);

export function isValidTargetLanguageCode(code: unknown): code is string {
  return typeof code === 'string' && ALLOWED_LANG_CODES.has(code.trim());
}

export function isValidPresetVoice(voice: unknown): voice is string {
  return typeof voice === 'string' && ALLOWED_VOICE_NAMES.has(voice.trim());
}

export function buildLiveTranslateConfig(params: {
  targetLanguageCode: string;
  echoTargetLanguage?: boolean;
  voiceName?: string;
}) {
  const voice = params.voiceName && isValidPresetVoice(params.voiceName) ? params.voiceName.trim() : '';
  return {
    responseModalities: [Modality.AUDIO],
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    translationConfig: {
      targetLanguageCode: params.targetLanguageCode.trim(),
      echoTargetLanguage: Boolean(params.echoTargetLanguage),
    },
    ...(voice
      ? {
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: voice,
              },
            },
          },
        }
      : {}),
  };
}

export interface LiveTranslateDeps {
  getLiveClient: () => GoogleGenAI | null;
  isConfigured: () => boolean;
  verifyToken: (token: string) => Promise<void>;
  logWarn?: (msg: string) => void;
}

function isSameOriginUpgrade(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const forwardedHost =
      typeof req.headers['x-forwarded-host'] === 'string'
        ? req.headers['x-forwarded-host'].split(',')[0].trim().toLowerCase()
        : '';
    const host = typeof req.headers.host === 'string' ? req.headers.host.trim().toLowerCase() : '';
    return originHost === forwardedHost || originHost === host;
  } catch {
    return false;
  }
}

function safeSendJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

export function attachLiveTranslateWebSocket(
  server: Server,
  deps: LiveTranslateDeps
): WebSocketServer {
  const logWarn = deps.logWarn ?? ((msg: string) => console.warn(msg));
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 256 * 1024,
  });

  server.on('upgrade', (req, socket, head) => {
    let pathname = '';
    try {
      pathname = new URL(req.url || '/', 'http://localhost').pathname;
    } catch {
      socket.destroy();
      return;
    }
    if (pathname !== LIVE_TRANSLATE_WS_PATH) {
      return;
    }
    if (!isSameOriginUpgrade(req)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (clientWs) => {
    let sessionPromise: Promise<{
      sendRealtimeInput: (params: { audio: { data: string; mimeType: string } }) => void;
      close: () => void;
    }> | null = null;
    let authenticated = false;
    let closing = false;
    let startedAtMs = 0;

    const cleanupSession = () => {
      if (closing) return;
      closing = true;
      if (sessionPromise) {
        const p = sessionPromise;
        sessionPromise = null;
        void p
          .then((session) => {
            try {
              session.close();
            } catch {
              // ignore already-closed session
            }
          })
          .catch(() => {
            // ignore failed connect teardown
          });
      }
    };

    const authTimer = setTimeout(() => {
      if (!authenticated) {
        safeSendJson(clientWs, {
          type: 'error',
          errorCode: 'AUTH_TIMEOUT',
          message: 'Authentication timed out. Please try again.',
        });
        clientWs.close(4001, 'Auth timeout');
      }
    }, 8000);
    authTimer.unref?.();

    const maxSessionTimer = setTimeout(() => {
      if (clientWs.readyState === WebSocket.OPEN) {
        safeSendJson(clientWs, {
          type: 'status',
          status: 'ended',
          message: 'Live translation session ended after 10 minutes. Start again anytime.',
        });
        cleanupSession();
        clientWs.close(1000, 'Max duration reached');
      }
    }, 10 * 60 * 1000);
    maxSessionTimer.unref?.();

    clientWs.on('message', async (rawData) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(rawData.toString()) as Record<string, unknown>;
      } catch {
        safeSendJson(clientWs, {
          type: 'error',
          errorCode: 'BAD_MESSAGE',
          message: 'Invalid message payload.',
        });
        return;
      }

      if (msg.type === 'stop') {
        cleanupSession();
        safeSendJson(clientWs, { type: 'status', status: 'stopped' });
        clientWs.close(1000, 'Stopped by client');
        return;
      }

      if (!authenticated) {
        if (msg.type !== 'auth' || typeof msg.token !== 'string' || !msg.token.trim()) {
          safeSendJson(clientWs, {
            type: 'error',
            errorCode: 'AUTH_REQUIRED',
            message: 'Sign in required before starting live translation.',
          });
          clientWs.close(4001, 'Unauthorized');
          return;
        }

        const targetLanguageCode =
          typeof msg.targetLanguageCode === 'string' ? msg.targetLanguageCode.trim() : '';
        if (!isValidTargetLanguageCode(targetLanguageCode)) {
          safeSendJson(clientWs, {
            type: 'error',
            errorCode: 'INVALID_LANGUAGE',
            message: 'Please choose a supported target language.',
          });
          clientWs.close(4002, 'Invalid language');
          return;
        }

        const voiceName =
          typeof msg.voiceName === 'string' && msg.voiceName.trim()
            ? msg.voiceName.trim()
            : undefined;
        if (voiceName && !isValidPresetVoice(voiceName)) {
          safeSendJson(clientWs, {
            type: 'error',
            errorCode: 'INVALID_VOICE',
            message: 'Please choose a valid preset voice or mirror speaker voice.',
          });
          clientWs.close(4003, 'Invalid voice');
          return;
        }

        try {
          await deps.verifyToken(msg.token.trim());
        } catch {
          logWarn('[LiveTranslate] WebSocket token verification failed.');
          safeSendJson(clientWs, {
            type: 'error',
            errorCode: 'AUTH_INVALID',
            message: 'Invalid or expired sign-in token. Please sign in again.',
          });
          clientWs.close(4001, 'Unauthorized');
          return;
        }

        clearTimeout(authTimer);
        authenticated = true;

        const liveAi = deps.getLiveClient();
        if (!liveAi || !deps.isConfigured()) {
          safeSendJson(clientWs, {
            type: 'error',
            errorCode: 'AI_UNAVAILABLE',
            message: 'Live translation service is temporarily unavailable.',
          });
          clientWs.close(1011, 'Service unavailable');
          return;
        }

        startedAtMs = Date.now();
        safeSendJson(clientWs, { type: 'status', status: 'connecting' });

        try {
          const connectPromise = liveAi.live.connect({
            model: LIVE_TRANSLATE_MODEL,
            config: buildLiveTranslateConfig({
              targetLanguageCode,
              echoTargetLanguage: msg.echoTargetLanguage === true,
              voiceName,
            }),
            callbacks: {
              onopen: () => {
                safeSendJson(clientWs, { type: 'status', status: 'ready', targetLanguageCode });
              },
              onmessage: (message: LiveServerMessage) => {
                const content = message.serverContent;
                if (content?.inputTranscription?.text) {
                  safeSendJson(clientWs, {
                    type: 'inputTranscript',
                    text: content.inputTranscription.text,
                  });
                }
                if (content?.outputTranscription?.text) {
                  safeSendJson(clientWs, {
                    type: 'outputTranscript',
                    text: content.outputTranscription.text,
                  });
                }
                if (content?.interrupted) {
                  safeSendJson(clientWs, { type: 'interrupted' });
                }
                for (const part of content?.modelTurn?.parts ?? []) {
                  if (part.inlineData?.data) {
                    safeSendJson(clientWs, {
                      type: 'audio',
                      data: part.inlineData.data,
                    });
                  }
                }
              },
              onerror: (err: unknown) => {
                const mapped = mapGeminiError(
                  err,
                  'Live translation connection encountered an error. Please try again.'
                );
                logWarn(`[LiveTranslate] errorCode=${mapped.errorCode} status=${mapped.httpStatus}`);
                safeSendJson(clientWs, {
                  type: 'error',
                  errorCode: mapped.errorCode,
                  message: mapped.message,
                });
              },
              onclose: () => {
                if (!closing && clientWs.readyState === WebSocket.OPEN) {
                  safeSendJson(clientWs, { type: 'status', status: 'closed' });
                  clientWs.close(1000, 'Upstream closed');
                }
              },
            },
          });

          sessionPromise = connectPromise;
          await connectPromise;
        } catch (err) {
          const mapped = mapGeminiError(
            err,
            'Could not start live translation right now. Please try again.'
          );
          logWarn(`[LiveTranslate] connect failed errorCode=${mapped.errorCode} status=${mapped.httpStatus}`);
          safeSendJson(clientWs, {
            type: 'error',
            errorCode: mapped.errorCode,
            message: mapped.message,
          });
          cleanupSession();
          clientWs.close(1011, 'Connect failed');
        }
        return;
      }

      // Audio streaming: strictly 16kHz PCM audio input only (no text/video/tools).
      if (msg.type === 'audio' && typeof msg.data === 'string' && msg.data.length > 0 && sessionPromise) {
        if (msg.data.length > 180_000) return;
        const audioData = msg.data;
        if (Date.now() - startedAtMs > 10 * 60 * 1000) return;
        sessionPromise
          .then((session) => {
            if (!closing) {
              session.sendRealtimeInput({
                audio: { data: audioData, mimeType: 'audio/pcm;rate=16000' },
              });
            }
          })
          .catch(() => {
            // error already surfaced on connect catch
          });
      }
    });

    clientWs.on('close', () => {
      clearTimeout(authTimer);
      clearTimeout(maxSessionTimer);
      cleanupSession();
    });

    clientWs.on('error', () => {
      clearTimeout(authTimer);
      clearTimeout(maxSessionTimer);
      cleanupSession();
    });
  });

  return wss;
}
