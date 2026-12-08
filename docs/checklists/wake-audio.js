class MynahMicrophone extends AudioWorkletProcessor {
  buffer = new Float32Array(2048);
  used = 0;

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    for (const sample of channel) {
      this.buffer[this.used++] = Number.isFinite(sample) ? Math.max(-1, Math.min(1, sample)) : 0;
      if (this.used === this.buffer.length) {
        this.port.postMessage(this.buffer, [this.buffer.buffer]);
        this.buffer = new Float32Array(2048);
        this.used = 0;
      }
    }
    return true;
  }
}
registerProcessor("mynah-microphone", MynahMicrophone);
