# Prague AI Voice deploy image
# Render-safe Dockerfile: installs dev deps during build, then production deps at runtime.
FROM node:20-bookworm-slim AS builder

WORKDIR /app

COPY package.json .npmrc ./
RUN npm install --include=dev --no-audit --no-fund

COPY . .
RUN test -x ./node_modules/.bin/tsc
RUN ./node_modules/.bin/tsc -p tsconfig.json

FROM node:20-bookworm-slim AS runner

WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 python3-pip ca-certificates curl espeak-ng ffmpeg \
  && rm -rf /var/lib/apt/lists/* \
  && python3 -m pip install --break-system-packages --no-cache-dir edge-tts==7.4.2 piper-tts==1.4.0

# Pin the retrained Czech neural voice, not the old Lessac-derived model.
ARG PIPER_VOICE_REV=0ca208afc2a2ee102b1e961e72e0a7e4907be3d0
ENV PIPER_CZECH_MODEL=/opt/piper/cs_CZ-jirka-medium.onnx
RUN mkdir -p /opt/piper \
  && for f in cs_CZ-jirka-medium.onnx cs_CZ-jirka-medium.onnx.json MODEL_CARD; do \
    curl --fail --location --retry 3 --connect-timeout 20 --max-time 240 \
      "https://huggingface.co/rhasspy/piper-voices/resolve/${PIPER_VOICE_REV}/cs/cs_CZ/jirka/medium/$f" -o "/opt/piper/$f" || exit 1; \
  done \
  && curl --fail --location --retry 3 --connect-timeout 20 --max-time 120 \
    "https://huggingface.co/rhasspy/piper-voices/resolve/${PIPER_VOICE_REV}/en/en_US/hifi_tts_92/medium/MODEL_CARD" -o /opt/piper/BASE_MODEL_CARD \
  && printf 'Dobrý den, toto je test českého hlasu.\n' > /tmp/tts-test.txt \
  && OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 piper -m "$PIPER_CZECH_MODEL" -i /tmp/tts-test.txt -f /tmp/piper-test.wav \
  && espeak-ng -v cs+f3 -s 155 -f /tmp/tts-test.txt -w /tmp/espeak-test.wav \
  && ffmpeg -nostdin -loglevel error -y -i /tmp/piper-test.wav -ac 1 -codec:a libmp3lame -b:a 64k /tmp/tts-test.mp3 \
  && test -s /tmp/tts-test.mp3 && test -s /tmp/espeak-test.wav \
  && rm -f /tmp/tts-test.txt /tmp/piper-test.wav /tmp/espeak-test.wav /tmp/tts-test.mp3

ENV NODE_ENV=production
ENV PORT=3000
ENV OMP_NUM_THREADS=1
ENV OPENBLAS_NUM_THREADS=1
ENV PIPER_MODEL=/opt/piper-voices/cs_CZ-jirka-medium.onnx

COPY package.json .npmrc ./
RUN npm install --omit=dev --no-audit --no-fund

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/public ./public
COPY --from=builder /app/data ./data
COPY --from=builder /app/docs ./docs
COPY --from=builder /app/assets ./assets
COPY --from=builder /app/README.md ./README.md

EXPOSE 3000

CMD ["npm", "start"]
