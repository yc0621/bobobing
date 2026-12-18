// Wave assets are preloaded independently of the game clock. No live speech service.
const calls = ['cake', 'pain', 'boast', 'knife', 'gun', 'dual', 'blast', 'lightning', 'guard', 'hole', 'med', 'bmed'];
const voiceFile = (side, index) => (side === 0 ? 'Kangkang' : 'Yaoyao') + index + '.wav';
const files = ['clap0.wav', 'clap1.wav', voiceFile(0, 12), voiceFile(1, 12), 'clap2.wav', 'clap3.wav'];
for (let i = 0; i < calls.length; i++) files.push(voiceFile(0, i), voiceFile(1, i));

function createSound() {
  let context, master;
  const groups = {};
  const live = new Set();
  const settings = { enabled: true, clap: 0.85, voice: 0.9, ui: 0.6 };
  const decoded = new Map();
  const pending = new Map();
  let alternate = 0;

  function decode(file, bytes) {
    if (!context) {
      pending.set(file, bytes);
      return;
    }
    try {
      // The callback signature also works on older mobile WebKit.
      context.decodeAudioData(bytes, buffer => decoded.set(file, buffer), () => {})?.catch(() => {});
    } catch { /* a broken sample must not hold up a round */ }
  }

  async function preload(file) {
    try {
      const embedded = globalThis.__BOBO_SOUNDS__?.[file];
      if (embedded) {
        const bytes = Uint8Array.from(atob(embedded.split(',')[1]), c => c.charCodeAt(0));
        decode(file, bytes.buffer);
      } else {
        const response = await fetch('sounds/' + file, { cache: 'force-cache' });
        if (response.ok) decode(file, await response.arrayBuffer());
      }
    } catch { /* play silently if a request fails */ }
  }
  if (globalThis.AudioContext || globalThis.webkitAudioContext) files.forEach(preload);

  function set(values) {
    Object.assign(settings, values);
    if (!master) return;
    const at = context.currentTime;
    master.gain.setTargetAtTime(settings.enabled ? 1 : 0, at, 0.006);
    for (const [channel, bus] of Object.entries(groups)) {
      bus.gain.setTargetAtTime(Math.min(1, Math.max(0, settings[channel])), at, 0.006);
    }
  }

  function unlock() {
    try {
      if (!context) {
        const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
        if (!Audio) return;
        context = new Audio({ latencyHint: 'interactive' });
        master = context.createGain();
        master.connect(context.destination);
        for (const channel of ['clap', 'voice', 'ui']) {
          groups[channel] = context.createGain();
          groups[channel].gain.value = settings[channel];
          groups[channel].connect(master);
        }
        master.gain.value = settings.enabled ? 1 : 0;
        for (const [file, bytes] of pending) decode(file, bytes);
        pending.clear();
        // Activate output within the tap handler, including iOS silent starts.
        const first = context.createBufferSource();
        first.buffer = context.createBuffer(1, 1, context.sampleRate);
        first.connect(master);
        first.start();
      }
      if (context.state !== 'running') context.resume()?.catch(() => {});
    } catch { /* visual beats and all controls remain usable without audio */ }
  }

  function track(source) {
    live.add(source);
    source.onended = () => {
      live.delete(source);
      source.disconnect();
    };
  }

  function stop() {
    for (const source of live) {
      try { source.stop(); } catch { /* already finished */ }
    }
    live.clear();
  }

  function sample(file, channel, when, volume, pan = 0) {
    const buffer = decoded.get(file);
    if (!buffer || !settings[channel]) return false;
    const source = context.createBufferSource();
    source.buffer = buffer;
    const gain = context.createGain();
    gain.gain.value = volume;
    source.connect(gain);
    if (pan && context.createStereoPanner) {
      const panner = context.createStereoPanner();
      panner.pan.value = pan;
      gain.connect(panner);
      panner.connect(groups[channel]);
    } else {
      gain.connect(groups[channel]);
    }
    track(source);
    source.start(when);
    return true;
  }

  function tone(hz, duration, amplitude, when, channel = 'ui') {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = hz;
    gain.gain.setValueAtTime(0, when);
    gain.gain.linearRampToValueAtTime(amplitude, when + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + duration);
    oscillator.connect(gain);
    gain.connect(groups[channel]);
    track(oscillator);
    oscillator.start(when);
    oscillator.stop(when + duration + 0.005);
  }

  function beat(index) {
    if (!context || !settings.enabled) return;
    const time = context.currentTime;
    if (index === 0) alternate = 2 - alternate;
    const clap = 'clap' + (alternate + index) + '.wav';
    if (!sample(clap, 'clap', time, 0.92) && !sample('clap' + index + '.wav', 'clap', time, 0.92)) {
      tone(index === 0 ? 705 : 835, 0.07, 0.13, time, 'clap');
    }
    sample(voiceFile(0, 12), 'voice', time + 0.015, 0.52, -0.36);
    sample(voiceFile(1, 12), 'voice', time + 0.026, 0.47, 0.36);
  }

  function shout(humanId, cpuId) {
    if (context && settings.enabled) {
      const now = context.currentTime;
      // A small natural onset difference helps with phone speakers that mix to mono.
      sample(voiceFile(0, calls.indexOf(humanId)), 'voice', now, 0.78, -0.55);
      sample(voiceFile(1, calls.indexOf(cpuId)), 'voice', now + 0.046, 0.77, 0.55);
    }
    // Longest phrase is 594 ms. Keep muted turns exactly as long as audible turns.
    return 850;
  }

  function result(kind) {
    if (!context || !settings.enabled) return;
    const notes = kind === 'win' ? [523, 659, 784, 1047] : kind === 'lose' ? [494, 415, 330] : [523, 523];
    const now = context.currentTime;
    notes.forEach((frequency, index) => tone(frequency, 0.28, 0.18, now + index * 0.085));
  }

  function click() {
    if (context && settings.enabled) tone(774, 0.062, 0.115, context.currentTime);
  }

  return { unlock, set, beat, shout, result, click, stop };
}

export const sound = createSound();
