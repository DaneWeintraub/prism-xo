// Convert microphone samples to 80 ms of mono PCM per message, independent
// of the audio device's sample rate. Output is silent to prevent feedback.
class PrismCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.packet = new Int16Array(1280);
    this.index = this.phase = this.sum = this.samples = 0;
  }

  process(inputs) {
    const input = inputs[0][0];
    if (input) for (const value of input) {
      this.sum += value;
      this.samples++;
      this.phase += 16000;
      if (this.phase < sampleRate) continue;
      this.phase -= sampleRate;
      this.packet[this.index++] = Math.round(32767 * Math.max(-1, Math.min(1, this.sum / this.samples)));
      this.sum = this.samples = 0;
      if (this.index === this.packet.length) {
        this.port.postMessage(this.packet.buffer, [this.packet.buffer]);
        this.packet = new Int16Array(1280);
        this.index = 0;
      }
    }
    return true;
  }
}
registerProcessor('prism-capture', PrismCapture);
