export function createPartyAudio() {
  let context;
  let active;
  let localClip;
  let demoClip;
  let recordingTimer;
  const enabled = () => localStorage.getItem('party-effects') !== 'off';

  function wake() {
    const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (!Context) return;
    try {
      context ??= new Context();
      if (context.state !== 'running') context.resume().catch(() => {});
    } catch { /* Audio availability should never block a game control. */ }
  }

  function stopEffects() {
    if (!active) return;
    active.gain.setTargetAtTime(0, context.currentTime, .008);
    active = undefined;
  }

  function bell(bus, pitch, start, duration, volume) {
    for (const [ratio, level, decay] of [[1, 1, 1], [2.01, .20, .64], [3.99, .056, .38]]) {
      const tone = context.createOscillator();
      const envelope = context.createGain();
      const end = start + duration * decay;
      tone.frequency.value = pitch * ratio;
      envelope.gain.setValueAtTime(.0001, start);
      envelope.gain.exponentialRampToValueAtTime(volume * level, start + .009);
      envelope.gain.exponentialRampToValueAtTime(.0001, end);
      tone.connect(envelope).connect(bus);
      tone.start(start);
      tone.stop(end + .012);
    }
  }

  function wind(bus, start) {
    const duration = 1.58;
    const buffer = context.createBuffer(1, Math.floor(context.sampleRate * duration), context.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    const source = context.createBufferSource();
    source.buffer = buffer;
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = .55;
    filter.frequency.setValueAtTime(370, start);
    filter.frequency.exponentialRampToValueAtTime(1160, start + .65);
    filter.frequency.exponentialRampToValueAtTime(630, start + 1.55);
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(.0001, start);
    envelope.gain.linearRampToValueAtTime(.17, start + .53);
    envelope.gain.exponentialRampToValueAtTime(.0001, start + 1.57);
    source.connect(filter).connect(envelope).connect(bus);
    source.start(start);
  }

  function play(cue, points = 1, scoreKey = '', roundId = 0) {
    if (!enabled() || !context) return;
    if (context.state !== 'running') {
      const expires = performance.now() + 750;
      context.resume().then(() => {
        if (context.state === 'running' && performance.now() < expires) play(cue, points, scoreKey, roundId);
      }).catch(() => {});
      return;
    }
    if (scoreKey) {
      if (Number(localStorage.getItem(scoreKey)) >= roundId) return;
      localStorage.setItem(scoreKey, String(roundId));
    }
    stopEffects();
    const bus = context.createGain();
    bus.gain.value = .7;
    bus.connect(context.destination);
    active = bus;
    const start = context.currentTime + .025;
    if (cue === 'score') {
      bell(bus, 659.25, start + .025, .38, .135);
      bell(bus, 880, start + .115, .41, .115);
      bell(bus, 1108.73, start + .195, .46, .094);
      if (points > 1) bell(bus, 1318.51, start + .285, .44, .073);
    } else if (cue === 'storm') {
      wind(bus, start);
      bell(bus, 987.77, start + .92, .4, .037);
    } else if (cue === 'sleigh') {
      bell(bus, 1244.51, start + .05, .28, .031);
      bell(bus, 1479.98, start + .22, .32, .025);
      bell(bus, 1108.73, start + .37, .34, .018);
    } else {
      bell(bus, 293.66, start, .20, .066);
    }
    setTimeout(() => {
      if (active === bus) active = undefined;
      bus.disconnect();
    }, cue === 'storm' ? 1800 : 1050);
  }

  function stopClip() {
    clearTimeout(recordingTimer);
    if (localClip) {
      localClip.pause();
      URL.revokeObjectURL(localClip.src);
      localClip = undefined;
    }
    if (demoClip) {
      demoClip.disconnect();
      demoClip = undefined;
    }
  }

  function clip(file, number) {
    stopEffects();
    stopClip();
    if (file) {
      const audio = new Audio(URL.createObjectURL(file));
      localClip = audio;
      audio.play().catch(() => { if (localClip === audio) stopClip(); });
    } else if (context) {
      const bus = context.createGain();
      bus.connect(context.destination);
      demoClip = bus;
      const tunes = [[0, 5, 4, 8, 2, 5, 11, 8, 0], [1, 8, 3, 10, 5, 3, 8, 10, 1], [0, 0, 7, 5, 2, 5, 9, 2, 0]];
      for (const [i, note] of tunes[number % tunes.length].entries()) {
        bell(bus, (293.66 + number * 13) * 2 ** (note / 12), context.currentTime + .06 + i * .58, .48, .105);
      }
    }
    recordingTimer = setTimeout(stopClip, 5900);
  }

  return {
    wake, play, clip, stopClip,
    test() {
      wake();
      if (context) context.resume().then(() => play('score')).catch(() => {});
    },
    enabled,
    toggle() {
      const next = !enabled();
      localStorage.setItem('party-effects', next ? 'on' : 'off');
      if (!next) stopEffects();
    },
  };
}

function audioDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('new-year-local-tracks', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('playlists');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function readClips(key) {
  const db = await audioDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction('playlists').objectStore('playlists').get(key);
      request.onsuccess = () => resolve(request.result ?? []);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

export async function writeClips(key, clips) {
  const db = await audioDatabase();
  try {
    await new Promise((resolve, reject) => {
      const transaction = db.transaction('playlists', 'readwrite');
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
      transaction.objectStore('playlists').put([...clips], key);
    });
  } finally {
    db.close();
  }
}
