import createPocketSphinx from "./pocketsphinx.mjs";

const module = await createPocketSphinx({ locateFile: (file) => new URL(file, import.meta.url).href });
if (module._keyword_open() < 0) throw new Error("Couldn’t initialize local wake detection.");
const offset = module._keyword_buffer() / Int16Array.BYTES_PER_ELEMENT;

self.onmessage = ({ data }) => {
  if (data.action === "reset") {
    self.postMessage(module._keyword_reset());
    return;
  }
  const samples = data.samples;
  const pcm = module.HEAP16;
  for (let index = 0; index < samples.length; index++) {
    pcm[offset + index] = samples[index] * (samples[index] < 0 ? 32768 : 32767);
  }
  self.postMessage(module._keyword_process(samples.length));
};
self.postMessage("ready");
