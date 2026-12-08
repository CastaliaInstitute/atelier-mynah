// Test a tiny WebAssembly module containing SIMD instructions before loading the model.
const simdProbe = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123,
  3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11);

async function loadWakeDetector(signal) {
  if (!globalThis.WebAssembly?.validate(simdProbe)) {
    const { createLegacyDetector } = await import("./wake-legacy/detector.js");
    if (signal.aborted) throw signal.reason;
    return await createLegacyDetector(signal);
  }
  const [module, metadata, model] = await Promise.all([
    import("./wake-model/detector.js"),
    fetch("./wake-model/model.json", { signal }),
    fetch("./wake-model/model.data", { signal }),
  ]);
  if (!metadata.ok || !model.ok) throw new Error("Couldn’t load the Mynah wake-word model.");
  return await module.createKeywordSpotter({
    signal,
    model: { metadata: await metadata.json(), data: await model.arrayBuffer() },
    keywords: [{
      label: "Mynah",
      matches: [{ tokens: ["M", "AY1", "N", "AH0"] }, { tokens: ["M", "AY1", "N", "AH1"] }],
    }],
  });
}

export async function startHandsFree({ onWake, onIdle, onCommand, onError, isBusy, signal }) {
  const context = new AudioContext({ sampleRate: 16000 });
  let stream;
  let source;
  let reader;
  let detector;
  let closed = false;

  function close() {
    if (closed) return;
    closed = true;
    reader?.disconnect();
    source?.disconnect();
    stream?.getTracks().forEach((track) => track.stop());
    detector?.dispose();
    void context.close().catch(() => {});
  }

  signal.addEventListener("abort", close, { once: true });
  try {
    await context.resume();
    if (closed) return close;
    const [loadedDetector] = await Promise.all([
      loadWakeDetector(signal),
      context.audioWorklet.addModule("./wake-audio.js"),
    ]);
    detector = loadedDetector;
    if (closed) {
      detector.dispose();
      return close;
    }
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
    });
    if (closed) {
      stream.getTracks().forEach((track) => track.stop());
      return close;
    }
    stream.getAudioTracks()[0].addEventListener("ended", () => {
      close();
      onError(new Error("Microphone disconnected."));
    });
    source = context.createMediaStreamSource(stream);
    reader = new AudioWorkletNode(context, "mynah-microphone");
    const frameMs = 2048 / context.sampleRate * 1000;
    const retainFrames = Math.ceil(700 / frameMs);
    let recent = [];
    let command = [];
    let armed = false;
    let elapsed = 0;
    let quiet = 0;
    let speech = 0;
    let floor = 0.004;
    let queued = 0;
    let pending = Promise.resolve();

    async function reset() {
      armed = false;
      recent = [];
      command = [];
      elapsed = quiet = speech = 0;
      await detector.reset();
    }

    async function process(samples) {
      if (closed) return;
      if (isBusy()) {
        if (recent.length || armed) await reset();
        return;
      }
      const rms = Math.sqrt(samples.reduce((energy, value) => energy + value * value, 0) / samples.length);
      if (!armed) {
        if (rms < 0.025) floor = floor * 0.95 + rms * 0.05;
        recent.push(samples);
        if (recent.length > retainFrames) recent.shift();
        const hits = await detector.processAudio(samples, context.sampleRate);
        if (closed || !hits.length) return;
        command = recent;
        recent = [];
        armed = true;
        onWake();
        return;
      }

      command.push(samples);
      elapsed += frameMs;
      if (rms > Math.max(0.009, floor * 2.5)) {
        quiet = 0;
        speech += frameMs;
      } else {
        floor = floor * 0.95 + rms * 0.05;
        quiet += frameMs;
      }
      if (speech >= 180 && (quiet >= 800 || elapsed >= 10000)) {
        const clip = command;
        await reset();
        if (!closed) onCommand(clip, context.sampleRate);
      } else if (elapsed >= 5000 && speech < 180) {
        await reset();
        if (!closed) onIdle();
      }
    }

    reader.port.onmessage = ({ data }) => {
      if (queued >= 12) {
        close();
        onError(new Error("The tablet couldn’t keep up with wake-word detection. Use Talk to Mynah."));
        return;
      }
      queued++;
      pending = pending.then(() => process(data)).catch((error) => {
        if (!closed) {
          close();
          onError(error);
        }
      }).finally(() => queued--);
    };
    source.connect(reader);
    const mute = context.createGain();
    mute.gain.value = 0;
    reader.connect(mute).connect(context.destination);
    return close;
  } catch (error) {
    close();
    throw error;
  }
}
