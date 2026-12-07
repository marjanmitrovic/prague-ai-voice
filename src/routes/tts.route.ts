import type { FastifyInstance, FastifyBaseLogger } from 'fastify';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { env } from '../config/env.js';

const run = promisify(execFile);
const voices = ['cs-CZ-Jirka', 'cs-CZ-VlastaNeural', 'cs-CZ-AntoninNeural'] as const;
type Voice = typeof voices[number];
type Engine = 'edge-tts' | 'piper' | 'espeak-ng';
type Audio = { bytes: Buffer; engine: Engine; voice: string };
const model = process.env.PIPER_CZECH_MODEL || '/opt/piper/cs_CZ-jirka-medium.onnx';
const edgePython = env.EDGE_TTS_PYTHON || 'python3';
const options = { timeout: 18000, windowsHide: true, maxBuffer: 1024 * 1024 };
const schema = z.object({
  text: z.string().trim().min(1).max(1000),
  voice: z.enum(voices).optional(),
  engine: z.enum(['neural', 'edge-tts']).optional(),
});
let edgeRetryAt = 0;
let active = false;
let lastEngine: Engine | null = null;
const safeError = { ok: false, error: 'neural_tts_unavailable', message: 'Český hlas je momentálně nedostupný. Zkuste to prosím znovu.' };

function failureKind(error: unknown): string {
  const err = error as { code?: string | number; killed?: boolean; message?: string };
  if (err?.killed) return 'timeout';
  if (/403|forbidden/i.test(err?.message || '')) return 'upstream_403';
  if (err?.code === 'ENOENT') return 'missing_dependency';
  return 'synthesis_failed';
}
async function available(file: string): Promise<boolean> {
  try { return (await stat(file)).size > 0; } catch { return false; }
}
async function nonempty(file: string): Promise<Buffer> {
  const bytes = await readFile(file);
  if (bytes.length < 128) throw new Error('empty_audio');
  return bytes;
}
async function synthesize(text: string, voice: Voice, log: FastifyBaseLogger, offlineOnly = false): Promise<Audio> {
  const folder = await mkdtemp(path.join(tmpdir(), 'pav-tts-'));
  const mp3 = path.join(folder, 'speech.mp3');
  const wav = path.join(folder, 'speech.wav');
  const input = path.join(folder, 'input.txt');
  try {
    await writeFile(input, text, 'utf8');
    // Do not probe a remote voice-list endpoint for every request.
    if (voice !== 'cs-CZ-Jirka' && Date.now() >= edgeRetryAt) {
      try {
        await run(edgePython, ['-m', 'edge_tts', '--voice', voice, '--rate=-4%', '--text=' + text, '--write-media', mp3], options);
        const bytes = await nonempty(mp3);
        edgeRetryAt = 0;
        return { bytes, engine: 'edge-tts', voice };
      } catch (error) {
        edgeRetryAt = Date.now() + 10 * 60 * 1000;
        log.warn({ engine: 'edge-tts', reason: failureKind(error) }, 'TTS: switching to local voice');
      }
    }
    const encode = async () => {
      await run('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', wav, '-ac', '1', '-codec:a', 'libmp3lame', '-b:a', '64k', mp3], options);
      return nonempty(mp3);
    };
    try {
      await rm(wav, { force: true });
      await run('piper', ['-m', model, '-i', input, '-f', wav], { ...options, env: { ...process.env, OMP_NUM_THREADS: '1', OPENBLAS_NUM_THREADS: '1' } });
      return { bytes: await encode(), engine: 'piper', voice: 'cs-CZ-Jirka' };
    } catch (error) {
      log.warn({ engine: 'piper', reason: failureKind(error) }, 'TTS: switching to basic local voice');
    }
    await rm(wav, { force: true });
    await run('espeak-ng', ['-v', voice === 'cs-CZ-VlastaNeural' ? 'cs+f3' : 'cs', '-s', '155', '-f', input, '-w', wav], options);
    return { bytes: await encode(), engine: 'espeak-ng', voice: 'cs-CZ' };
  } finally {
    await rm(folder, { recursive: true, force: true }).catch(() => undefined);
  }
}
async function generate(text: string, voice: Voice, log: FastifyBaseLogger, offlineOnly = false): Promise<Audio> {
  active = true;
  try {
    const audio = await synthesize(text, voice, log, offlineOnly);
    lastEngine = audio.engine;
    return audio;
  } finally {
    active = false;
  }
}
export async function ttsRoute(app: FastifyInstance): Promise<void> {
  app.get('/api/tts/status', async (_request, reply) => {
    const localModel = await available(model) && await available(model + '.json');
    const basicLocal = await available('/usr/bin/espeak-ng') && await available('/usr/bin/ffmpeg');
    reply.header('Cache-Control', 'no-store');
    return {
      ok: localModel || basicLocal || lastEngine !== null,
      preferredEngine: localModel ? 'piper' : basicLocal ? 'espeak-ng' : null,
      edgeTts: { ok: lastEngine === 'edge-tts' && Date.now() >= edgeRetryAt, voices: voices.slice(1), defaultVoice: 'cs-CZ-VlastaNeural', paidApiRequired: false },
      defaultVoice: voices[0],
      externalServiceRequiredForDefault: false,
      localTts: { piperModelPresent: localModel, basicVoicePresent: basicLocal },
      lastSuccessfulEngine: lastEngine,
      browserFallbackDisabled: true,
      upstreamReliability: 'offline-default-with-optional-online-voices',
      productionRecommendation: 'Český hlas má místní zálohu bez externího API.',
      rateArgument: '--rate=-4%',
    };
  });
  app.get('/api/tts/self-test', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (active) return reply.code(429).send({ ok: false, error: 'tts_busy', message: 'Hlas se právě připravuje. Zkuste to za chvíli.' });
    try {
      const offlineOnly = (request.query as { offline?: string } | undefined)?.offline === '1';
      const result = await generate('Dobrý den, toto je test českého hlasu.', voices[0], request.log, offlineOnly);
      return { ok: true, engine: result.engine, voice: result.voice, bytes: result.bytes.length, offlineOnly };
    } catch (error) {
      request.log.warn({ reason: failureKind(error) }, 'TTS self-test failed');
      return reply.code(503).send(safeError);
    }
  });
  app.post('/api/tts/czech', async (request, reply) => {
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request', message: 'Zadejte text o délce 1 až 1000 znaků.' });
    const text = parsed.data.text.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!text) return reply.code(400).send({ error: 'invalid_request', message: 'Zadejte text.' });
    reply.header('Cache-Control', 'no-store');
    if (active) return reply.code(429).send({ ok: false, error: 'tts_busy', message: 'Hlas se právě připravuje. Zkuste to za chvíli.' });
    try {
      const result = await generate(text, parsed.data.voice ?? voices[0], request.log);
      return reply.type('audio/mpeg').header('X-TTS-Engine', result.engine).header('X-TTS-Voice', result.voice).send(result.bytes);
    } catch (error) {
      request.log.warn({ reason: failureKind(error) }, 'TTS synthesis failed');
      return reply.code(503).send(safeError);
    }
  });
}
