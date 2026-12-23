import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Languages, Mic, MicOff, RotateCcw, Volume2 } from 'lucide-react';
import { auth } from '../firebase';
import { buildWsUrl, float32ToPcm16Base64, pcm16Base64ToFloat32 } from '../utils/pcmAudio';

const WS_PATH = '/api/ws/live-translate';

const TARGET_LANGUAGES = [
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

const PRESET_VOICES = ['Kore', 'Puck', 'Zephyr', 'Charon', 'Fenrir'] as const;

type ConnectionState = 'ready' | 'connecting' | 'listening' | 'stopped';

interface LiveServerEvent {
  type?: string;
  status?: string;
  text?: string;
  data?: string;
  message?: string;
  errorCode?: string;
}

export const LiveTranslateView: React.FC = () => {
  const [targetLanguageCode, setTargetLanguageCode] = useState<string>('en');
  const [voiceName, setVoiceName] = useState<string>('');
  const [echoTargetLanguage, setEchoTargetLanguage] = useState<boolean>(false);
  const [status, setStatus] = useState<ConnectionState>('ready');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [inputTranscript, setInputTranscript] = useState<string>('');
  const [outputTranscript, setOutputTranscript] = useState<string>('');

  const wsRef = useRef<WebSocket | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const activePlaybackSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextStartTimeRef = useRef<number>(0);
  const streamingRef = useRef<boolean>(false);

  const stopPlaybackQueue = useCallback(() => {
    for (const src of activePlaybackSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // ignore already-stopped buffer sources
      }
      try {
        src.disconnect();
      } catch {
        // ignore disconnect failures
      }
    }
    activePlaybackSourcesRef.current.clear();
    nextStartTimeRef.current = outputCtxRef.current ? outputCtxRef.current.currentTime : 0;
  }, []);

  const teardown = useCallback(
    (nextStatus: ConnectionState) => {
      streamingRef.current = false;

      if (processorRef.current) {
        processorRef.current.onaudioprocess = null;
        try {
          processorRef.current.disconnect();
        } catch {
          // ignore
        }
        processorRef.current = null;
      }

      if (sourceNodeRef.current) {
        try {
          sourceNodeRef.current.disconnect();
        } catch {
          // ignore
        }
        sourceNodeRef.current = null;
      }

      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((track) => track.stop());
        mediaStreamRef.current = null;
      }

      stopPlaybackQueue();

      if (inputCtxRef.current) {
        void inputCtxRef.current.close().catch(() => undefined);
        inputCtxRef.current = null;
      }

      if (outputCtxRef.current) {
        void outputCtxRef.current.close().catch(() => undefined);
        outputCtxRef.current = null;
      }

      if (wsRef.current) {
        const socket = wsRef.current;
        wsRef.current = null;
        try {
          if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: 'stop' }));
          }
          socket.close();
        } catch {
          // ignore
        }
      }

      setStatus(nextStatus);
    },
    [stopPlaybackQueue]
  );

  useEffect(() => {
    return () => {
      teardown('stopped');
    };
  }, [teardown]);

  const schedulePcm24Playback = useCallback((base64Pcm: string) => {
    const outCtx = outputCtxRef.current;
    if (!outCtx) return;
    if (outCtx.state === 'suspended') {
      void outCtx.resume().catch(() => undefined);
    }

    const floatSamples = pcm16Base64ToFloat32(base64Pcm);
    if (floatSamples.length === 0) return;

    const buffer = outCtx.createBuffer(1, floatSamples.length, 24000);
    buffer.getChannelData(0).set(floatSamples);

    const source = outCtx.createBufferSource();
    source.buffer = buffer;
    source.connect(outCtx.destination);

    const now = outCtx.currentTime;
    const startAt = Math.max(nextStartTimeRef.current, now);
    source.start(startAt);
    nextStartTimeRef.current = startAt + buffer.duration;

    activePlaybackSourcesRef.current.add(source);
    source.onended = () => {
      activePlaybackSourcesRef.current.delete(source);
    };
  }, []);

  const handleStart = async () => {
    setErrorMsg(null);
    setInfoMsg(null);

    const currentUser = auth.currentUser;
    if (!currentUser) {
      setErrorMsg('Please sign in again before starting live translation.');
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMsg('Microphone capture is not supported in this browser.');
      return;
    }

    setStatus('connecting');

    let stream: MediaStream;
    let idToken: string;
    try {
      idToken = await currentUser.getIdToken();
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          sampleRate: 16000,
          echoCancellation: true,
          noiseSuppression: true,
        },
      });
    } catch {
      setStatus('ready');
      setErrorMsg('Microphone permission is required for live translation.');
      return;
    }

    mediaStreamRef.current = stream;

    const inputCtx = new AudioContext({ sampleRate: 16000 });
    const outputCtx = new AudioContext({ sampleRate: 24000 });
    inputCtxRef.current = inputCtx;
    outputCtxRef.current = outputCtx;
    nextStartTimeRef.current = outputCtx.currentTime;

    void inputCtx.resume().catch(() => undefined);
    void outputCtx.resume().catch(() => undefined);

    const ws = new WebSocket(buildWsUrl(WS_PATH));
    wsRef.current = ws;

    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          type: 'auth',
          token: idToken,
          targetLanguageCode,
          ...(voiceName ? { voiceName } : {}),
          echoTargetLanguage,
        })
      );
    };

    ws.onmessage = (event) => {
      let msg: LiveServerEvent;
      try {
        msg = JSON.parse(String(event.data)) as LiveServerEvent;
      } catch {
        return;
      }

      if (msg.type === 'status') {
        if (msg.status === 'ready') {
          if (!streamingRef.current && inputCtxRef.current && mediaStreamRef.current) {
            const micSource = inputCtxRef.current.createMediaStreamSource(mediaStreamRef.current);
            const processor = inputCtxRef.current.createScriptProcessor(4096, 1, 1);
            sourceNodeRef.current = micSource;
            processorRef.current = processor;

            processor.onaudioprocess = (audioEvent) => {
              if (!streamingRef.current) return;
              const socket = wsRef.current;
              if (!socket || socket.readyState !== WebSocket.OPEN) return;
              const pcmData = audioEvent.inputBuffer.getChannelData(0);
              const base64 = float32ToPcm16Base64(pcmData);
              socket.send(JSON.stringify({ type: 'audio', data: base64 }));
            };

            micSource.connect(processor);
            processor.connect(inputCtxRef.current.destination);
            streamingRef.current = true;
          }
          setStatus('listening');
        } else if (msg.status === 'ended' || msg.status === 'closed' || msg.status === 'stopped') {
          if (msg.message) setInfoMsg(msg.message);
          teardown('stopped');
        }
        return;
      }

      if (msg.type === 'inputTranscript' && typeof msg.text === 'string') {
        setInputTranscript((prev) => `${prev}${prev && !prev.endsWith(' ') && !msg.text!.startsWith(' ') ? ' ' : ''}${msg.text}`);
        return;
      }

      if (msg.type === 'outputTranscript' && typeof msg.text === 'string') {
        setOutputTranscript((prev) => `${prev}${prev && !prev.endsWith(' ') && !msg.text!.startsWith(' ') ? ' ' : ''}${msg.text}`);
        return;
      }

      if (msg.type === 'audio' && typeof msg.data === 'string') {
        schedulePcm24Playback(msg.data);
        return;
      }

      if (msg.type === 'interrupted') {
        stopPlaybackQueue();
        return;
      }

      if (msg.type === 'error') {
        setErrorMsg(msg.message || 'Live translation encountered an error.');
        teardown('stopped');
      }
    };

    ws.onerror = () => {
      setErrorMsg('Could not connect to live translation. Please try again.');
      teardown('stopped');
    };

    ws.onclose = () => {
      if (wsRef.current === ws) {
        teardown('stopped');
      }
    };
  };

  const handleStop = () => {
    teardown('stopped');
  };

  const handleClear = () => {
    setInputTranscript('');
    setOutputTranscript('');
    setErrorMsg(null);
    setInfoMsg(null);
  };

  const isBusy = status === 'connecting' || status === 'listening';
  const statusLabel =
    status === 'connecting'
      ? 'Connecting'
      : status === 'listening'
      ? 'Listening'
      : status === 'stopped'
      ? 'Stopped'
      : 'Ready';

  const selectedLangLabel =
    TARGET_LANGUAGES.find((l) => l.code === targetLanguageCode)?.label ?? 'English';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-[#0F766E] dark:text-[#5EEAD4]">
            <Languages className="w-5 h-5" />
            <span className="text-xs font-semibold uppercase tracking-wide">Real-time speech</span>
          </div>
          <h1 className="mt-1 text-2xl font-bold font-display text-[#0F172A] dark:text-[#F1F5F9]">
            Live Translate
          </h1>
          <p className="mt-1 text-sm text-[#475569] dark:text-[#CBD5E1]">
            Speak with domestic staff, vendors, or relatives across languages with instant voice and transcript translation.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg border ${
              status === 'listening'
                ? 'bg-[#E6F4F2] dark:bg-[#14B8A6]/15 border-[#0F766E] text-[#0F766E] dark:text-[#5EEAD4]'
                : status === 'connecting'
                ? 'bg-[#FEF3C7] dark:bg-[#D97706]/15 border-[#D97706]/40 text-[#92400E] dark:text-[#FBBF24]'
                : 'bg-white dark:bg-[#121821] border-[#E4EBE7] dark:border-[#232D3B] text-[#475569] dark:text-[#CBD5E1]'
            }`}
          >
            {statusLabel}
          </span>
          {(inputTranscript || outputTranscript) && (
            <button
              type="button"
              onClick={handleClear}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#475569] dark:text-[#CBD5E1] hover:border-[#0F766E] transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Clear
            </button>
          )}
        </div>
      </div>

      <section className="bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl p-6 fintech-card space-y-5">
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label
              htmlFor="translate-target-lang"
              className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5"
            >
              Translate Into
            </label>
            <select
              id="translate-target-lang"
              value={targetLanguageCode}
              disabled={isBusy}
              onChange={(e) => setTargetLanguageCode(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-xl text-[#0F172A] dark:text-[#F1F5F9] disabled:opacity-60"
            >
              {TARGET_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="translate-voice"
              className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5"
            >
              Voice Style
            </label>
            <select
              id="translate-voice"
              value={voiceName}
              disabled={isBusy}
              onChange={(e) => setVoiceName(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-xl text-[#0F172A] dark:text-[#F1F5F9] disabled:opacity-60"
            >
              <option value="">Mirror speaker voice (default)</option>
              {PRESET_VOICES.map((voice) => (
                <option key={voice} value={voice}>
                  {voice}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-end">
            <label className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-xs font-medium bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-xl text-[#0F172A] dark:text-[#F1F5F9] cursor-pointer">
              <input
                type="checkbox"
                checked={echoTargetLanguage}
                disabled={isBusy}
                onChange={(e) => setEchoTargetLanguage(e.target.checked)}
                className="accent-[#0F766E] w-4 h-4 rounded"
              />
              <span>Repeat speech already in {selectedLangLabel}</span>
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          {!isBusy ? (
            <button
              type="button"
              onClick={handleStart}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold bg-[#0F766E] hover:bg-[#0D645E] dark:bg-[#14B8A6] dark:hover:bg-[#2DD4BF] text-white dark:text-[#042F2E] rounded-xl transition-colors"
            >
              <Mic className="w-4 h-4" />
              Start Live Translation
            </button>
          ) : (
            <button
              type="button"
              onClick={handleStop}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold bg-[#DC2626] hover:bg-[#B91C1C] text-white rounded-xl transition-colors"
            >
              <MicOff className="w-4 h-4" />
              Stop
            </button>
          )}
          <span className="inline-flex items-center gap-1.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
            <Volume2 className="w-3.5 h-3.5" />
            16 kHz mic input · 24 kHz translated audio playback
          </span>
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="px-4 py-3 text-sm rounded-xl border border-[#DC2626]/30 bg-[#FEE2E2]/70 dark:bg-[#DC2626]/15 text-[#991B1B] dark:text-[#FCA5A5]"
          >
            {errorMsg}
          </div>
        )}

        {infoMsg && (
          <p className="px-4 py-3 text-sm rounded-xl border border-[#E4EBE7] dark:border-[#232D3B] bg-[#F8FAF8] dark:bg-[#0B0F14] text-[#475569] dark:text-[#CBD5E1]">
            {infoMsg}
          </p>
        )}
      </section>

      <div className="grid md:grid-cols-2 gap-5">
        <section className="bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl p-5 fintech-card min-h-[220px] flex flex-col">
          <div className="flex items-center justify-between gap-2 pb-3 mb-3 border-b border-[#E4EBE7] dark:border-[#232D3B]">
            <h2 className="text-sm font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
              Original Speech
            </h2>
            <span className="text-[11px] font-medium text-[#64748B] dark:text-[#94A3B8]">
              Auto-detected
            </span>
          </div>
          {inputTranscript ? (
            <p className="text-sm leading-relaxed text-[#0F172A] dark:text-[#F1F5F9] whitespace-pre-wrap">
              {inputTranscript}
            </p>
          ) : (
            <p className="text-sm text-[#94A3B8] dark:text-[#64748B]">
              Start speaking to see the live original transcript here.
            </p>
          )}
        </section>

        <section className="bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl p-5 fintech-card min-h-[220px] flex flex-col">
          <div className="flex items-center justify-between gap-2 pb-3 mb-3 border-b border-[#E4EBE7] dark:border-[#232D3B]">
            <h2 className="text-sm font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
              Translated Speech
            </h2>
            <span className="text-[11px] font-medium text-[#0F766E] dark:text-[#5EEAD4]">
              {selectedLangLabel}
            </span>
          </div>
          {outputTranscript ? (
            <p className="text-sm leading-relaxed text-[#0F172A] dark:text-[#F1F5F9] whitespace-pre-wrap">
              {outputTranscript}
            </p>
          ) : (
            <p className="text-sm text-[#94A3B8] dark:text-[#64748B]">
              Translated audio plays automatically and appears here in real time.
            </p>
          )}
        </section>
      </div>
    </div>
  );
};
