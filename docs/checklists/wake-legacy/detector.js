export async function createLegacyDetector(signal) {
  const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
  let pending;
  let failure;

  function close(error) {
    failure = error;
    worker.terminate();
    pending?.reject(error);
    pending = undefined;
  }

  worker.onmessage = ({ data }) => {
    const operation = pending;
    pending = undefined;
    if (data === -1) close(new Error("The local wake detector stopped. Enable hands-free to retry."));
    if (failure) operation?.reject(failure);
    else operation?.resolve(data);
  };
  worker.onerror = () => close(new Error("Couldn’t start local wake detection on this tablet."));
  signal.addEventListener("abort", () => close(new DOMException("Stopped", "AbortError")), { once: true });

  const timer = setTimeout(() => close(new Error("The wake model took too long to load.")), 45000);
  try {
    await new Promise((resolve, reject) => { pending = { resolve, reject }; });
  } finally {
    clearTimeout(timer);
  }

  function send(data) {
    if (failure) return Promise.reject(failure);
    return new Promise((resolve, reject) => {
      pending = { resolve, reject };
      worker.postMessage(data);
    });
  }

  return {
    async processAudio(samples, rate) {
      if (rate !== 16000) throw new Error("The tablet microphone couldn’t start at 16 kHz.");
      return (await send({ action: "audio", samples })) ? [{ label: "Mynah" }] : [];
    },
    reset: () => send({ action: "reset" }),
    dispose: () => close(new DOMException("Stopped", "AbortError")),
  };
}
