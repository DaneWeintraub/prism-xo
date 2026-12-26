// Only the Pages build loads this adapter. The endpoint is a public origin.
window.createPrismSocket = function ({ onState, disconnected, onVoice, feedback, sound }) {
  const endpoint = document.querySelector('meta[name="prism-rooms"]').content;
  let socket, sequence = 0, waiting, lastVersion;
  let audio, output, stream, capture, source, nextTime = 0;
  let attempt = 0, busy = false, received = 0, sent = 0;
  let enabled = sound();

  function unlock() {
    if (!window.AudioContext) return;
    if (!audio) {
      audio = new AudioContext();
      output = audio.createGain();
      output.gain.value = enabled ? 1 : 0;
      output.connect(audio.destination);
    }
    if (audio.state === 'suspended') audio.resume().catch(() => {});
  }

  function receive(packet) {
    if (!audio || !enabled || packet.byteLength !== 2560 || audio.state !== 'running') return;
    const samples = new Int16Array(packet);
    const buffer = audio.createBuffer(1, samples.length, 16000);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) channel[i] = samples[i] / 32768;
    if (nextTime < audio.currentTime) nextTime = audio.currentTime + .09;
    if (nextTime > audio.currentTime + .4) return;
    const player = audio.createBufferSource();
    player.buffer = buffer;
    player.connect(output);
    player.start(nextTime);
    nextTime += buffer.duration;
    received++;
  }

  function mute() {
    attempt++;
    busy = false;
    stream?.getTracks().forEach(track => { track.onended = null; track.stop(); });
    if (capture) capture.port.onmessage = null;
    source?.disconnect();
    capture?.disconnect();
    stream = source = capture = null;
    onVoice();
  }

  async function toggle() {
    if (stream || busy) return mute();
    const current = ++attempt;
    busy = true;
    onVoice();
    try {
      unlock();
      const input = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }
      });
      if (attempt !== current) {
        input.getTracks().forEach(track => track.stop());
        return;
      }
      stream = input;
      stream.getAudioTracks()[0].onended = mute;
      await audio.audioWorklet.addModule('./capture.js');
      if (attempt !== current) return;
      source = audio.createMediaStreamSource(stream);
      capture = new AudioWorkletNode(audio, 'prism-capture');
      capture.port.onmessage = ({ data }) => {
        if (current === attempt && socket?.readyState === 1 && socket.bufferedAmount < 10240) {
          socket.send(data);
          sent++;
        }
      };
      source.connect(capture).connect(audio.destination);
      busy = false;
      onVoice();
    } catch (error) {
      if (current !== attempt) return;
      mute();
      feedback(error.name === 'NotAllowedError' ? 'Microphone permission denied.' : 'Microphone unavailable.', true);
    }
  }

  function settle(error, result) {
    if (!waiting) return;
    const request = waiting;
    waiting = null;
    clearTimeout(request.timer);
    if (error) request.reject(error);
    else request.resolve(result);
  }

  function close() {
    const old = socket;
    socket = null;
    old?.close();
    settle(new Error('Room disconnected.'));
    mute();
    audio?.close().catch(() => {});
    audio = output = null;
    nextTime = 0;
  }

  function api(action, values) {
    const initial = ['create', 'join', 'state'].includes(action);
    if (waiting || (!initial && socket?.readyState !== 1)) return Promise.reject(new Error('Reconnecting…'));
    const id = ++sequence;
    const message = JSON.stringify({ action, id, ...values, version: lastVersion });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        settle(new Error('No response from the game server. Try again later.'));
        close();
        disconnected();
      }, 12000);
      waiting = { id, resolve, reject, timer };
      if (!initial) {
        socket.send(message);
        return;
      }
      let ws;
      try { ws = new WebSocket(endpoint + '/room/' + values.room); }
      catch { settle(new Error('Unable to connect to this room.')); return; }
      socket = ws;
      ws.binaryType = 'arraybuffer';
      ws.onopen = () => { if (ws === socket) ws.send(message); };
      ws.onmessage = ({ data }) => {
        if (socket !== ws) return;
        if (typeof data !== 'string') return receive(data);
        const result = JSON.parse(data);
        if (result.error) {
          const error = new Error(result.error);
          if (result.error === 'Room expired.' || result.error === 'Invalid seat.') error.status = 404;
          settle(error);
          return;
        }
        lastVersion = result.version;
        if (result.id === waiting?.id) settle(null, result);
        else onState(result);
      };
      ws.onclose = ({ code }) => {
        if (ws !== socket) return;
        settle(new Error('Room unavailable. Check the connection or try again later.'));
        close();
        disconnected(code);
      };
    });
  }

  return {
    api, close, mute, toggle, unlock,
    setSound(value) {
      enabled = value;
      if (value) unlock();
      if (output) output.gain.value = value ? 1 : 0;
    },
    get online() { return socket?.readyState === 1; },
    get voice() {
      const live = stream?.getAudioTracks()[0]?.readyState === 'live';
      return { microphoneOn: Boolean(live && !busy), captureActive: live, busy, received, sent, outputEnabled: enabled };
    }
  };
};
