# Hears voice messages with Whisper (MIT license), inside this machine: whisper.cpp and its smallest model that is
# good in Spanish and in English. About 7 seconds for each message in one processor, and 200 MB of memory.
# https://github.com/ggml-org/whisper.cpp/tree/v1.9.6/examples/server

FROM debian:bookworm-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends build-essential ca-certificates cmake curl git && rm -rf /var/lib/apt/lists/*
# The exact version, by its content: a tag can be moved.
RUN git init -q /whisper && cd /whisper && git remote add origin https://github.com/ggml-org/whisper.cpp \
  && git fetch -q --depth 1 origin 00c1630c14fc8fc187aa4c5ae3975d81ac2e6517 && git checkout -q FETCH_HEAD \
  && cmake -B build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DGGML_NATIVE=OFF -DWHISPER_BUILD_TESTS=OFF \
  && cmake --build build -j "$(nproc)" --target whisper-server
RUN curl -fsSL -o /model.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base-q5_1.bin \
  && echo "422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898  /model.bin" | sha256sum -c -

FROM debian:bookworm-slim
# ffmpeg opens what WhatsApp sends (Opus).
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg libgomp1 && rm -rf /var/lib/apt/lists/*
COPY --from=build /whisper/build/bin/whisper-server /usr/local/bin/
COPY --from=build /model.bin /model.bin
# The only place that can be written, and it is in memory: no voice stays on the disk.
WORKDIR /tmp
USER nobody
EXPOSE 8080
# A file that cannot be opened is left behind, so they are taken out.
CMD ["sh", "-c", "(while sleep 300; do find /tmp -name 'whisper-server-*' -mmin +5 -delete; done) & exec whisper-server --model /model.bin --host 0.0.0.0 --port 8080 --convert --language auto --no-language-probabilities"]
