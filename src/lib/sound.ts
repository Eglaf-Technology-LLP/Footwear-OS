import { useCounterLook } from '../data/counterWork';

let sound: AudioContext | null = null;
let last = { kind: '', at: 0 };

/** right: one high beep. wrong: two low ones. A camera and the counter may both ask for the same beep; it is heard once. */
export function play(kind: 'right' | 'wrong'): void {
  if (kind === last.kind && Date.now() - last.at < 200) return;
  last = { kind, at: Date.now() };
  if (!useCounterLook.getState().sound) return;
  navigator.vibrate?.(kind === 'right' ? 60 : [120, 60, 120]);
  try {
    sound ??= new AudioContext();
    if (sound.state === 'suspended') void sound.resume();
    for (const [from, length, pitch] of kind === 'right' ? [[0, 0.09, 1400]] as const : [[0, 0.16, 280], [0.22, 0.2, 220]] as const) {
      const tone = sound.createOscillator();
      const level = sound.createGain();
      level.gain.value = kind === 'right' ? 0.08 : 0.16;
      tone.type = kind === 'right' ? 'sine' : 'square';
      tone.frequency.value = pitch;
      tone.connect(level).connect(sound.destination);
      tone.start(sound.currentTime + from);
      tone.stop(sound.currentTime + from + length);
    }
  } catch {
    // no sound on this device
  }
}
