import type { FastifyInstance, FastifyBaseLogger } from 'fastify';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { env } from '../config/env.js';

const run = promisify(execFile);
const voices = ['cs-CZ-VlastaNeural', 'cs-CZ-AntoninNeural'] as const;
type Voice = typeof voices[number];
type Engine = 'edge-tts';
type Audio = { bytes: Buffer; engine: Engine; voice: string };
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
async function nonempty(file: string): Promise<Buffer> {
  const bytes = await readFile(file);
  if (bytes.length < 128) throw new Error('empty_audio');
  return bytes;
}
async function synthesize(text: string, voice: Voice, log: FastifyBaseLogger): Promise<Audio> {
  if (Date.now() < edgeRetryAt) throw new Error('upstream_cooldown');
  const folder = await mkdtemp(path.join(tmpdir(), 'pav-tts-'));
  const mp3 = path.join(folder, 'speech.mp3');
  try {
    await run(edgePython, ['-m', 'edge_tts', '--voice', voice, '--rate=-4%', '--text=' + text, '--write-media', mp3], options);
    const bytes = await nonempty(mp3);
    edgeRetryAt = 0;
    return { bytes, engine: 'edge-tts', voice };
  } catch (error) {
    edgeRetryAt = Date.now() + 60 * 1000;
    lastEngine = null;
    log.warn({ engine: 'edge-tts', reason: failureKind(error) }, 'Neural voice temporarily unavailable');
    throw error;
  } finally {
    await rm(folder, { recursive: true, force: true }).catch(() => undefined);
  }
}
async function generate(text: string, voice: Voice, log: FastifyBaseLogger): Promise<Audio> {
  active = true;
  try {
    const audio = await synthesize(text, voice, log);
    lastEngine = audio.engine;
    return audio;
  } finally {
    active = false;
  }
}
export async function ttsRoute(app: FastifyInstance): Promise<void> {
  app.get('/api/tts/status', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    return {
      ok: lastEngine === 'edge-tts' && Date.now() >= edgeRetryAt,
      preferredEngine: 'edge-tts',
      edgeTts: { ok: lastEngine === 'edge-tts' && Date.now() >= edgeRetryAt, voices, defaultVoice: voices[0], paidApiRequired: false },
      defaultVoice: voices[0],
      externalServiceRequiredForDefault: true,
      lastSuccessfulEngine: lastEngine,
      browserFallbackDisabled: true,
      upstreamReliability: 'best-effort-external-service',
      productionRecommendation: 'Pro spolehlivý provoz je nutná podporovaná služba s přirozeným českým hlasem.',
      rateArgument: '--rate=-4%',
    };
  });
  app.get('/api/tts/self-test', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (active) return reply.code(429).send({ ok: false, error: 'tts_busy', message: 'Hlas se právě připravuje. Zkuste to za chvíli.' });
    try {
      const result = await generate('Dobrý den, toto je test českého hlasu.', voices[0], request.log);
      return { ok: true, engine: result.engine, voice: result.voice, bytes: result.bytes.length };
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
