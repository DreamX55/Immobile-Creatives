// Tiny WebAudio beeper for collision alerts. Triggers a short repeating beep
// while active. Browsers require a user gesture before audio starts; we only
// resume on user interaction (button click).
let ctx: AudioContext | null = null;
let timer: number | null = null;

function getCtx() {
  if (!ctx) {
    type WindowWithWebkit = Window & { webkitAudioContext?: typeof AudioContext };
    const w = window as WindowWithWebkit;
    const Ctor = window.AudioContext || w.webkitAudioContext;
    if (!Ctor) return null;
    ctx = new Ctor();
  }
  return ctx;
}

function beep(freq = 880, durMs = 140) {
  const c = getCtx();
  if (!c) return;
  const o = c.createOscillator();
  const g = c.createGain();
  o.frequency.value = freq;
  o.type = "square";
  g.gain.value = 0.0001;
  o.connect(g).connect(c.destination);
  const now = c.currentTime;
  g.gain.exponentialRampToValueAtTime(0.18, now + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, now + durMs / 1000);
  o.start(now);
  o.stop(now + durMs / 1000 + 0.05);
}

export function startAlertBeep() {
  if (timer != null) return;
  beep();
  timer = window.setInterval(() => beep(), 700);
}

export function stopAlertBeep() {
  if (timer != null) { window.clearInterval(timer); timer = null; }
}

export async function unlockAudio() {
  const c = getCtx();
  if (c && c.state === "suspended") {
    try { await c.resume(); } catch { /* ignore */ }
  }
}
