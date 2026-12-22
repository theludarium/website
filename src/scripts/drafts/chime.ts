// The big screen's one sound: a short chime when a round's time is up. Web Audio only, no file. A browser plays
// sound only after a tap, so `unlock` runs inside the Start tap. Two soft sine notes, each with its own gain ramp,
// under one second in all. Spec: docs/drafts/PAGES.md section 10.1.

type AudioMaker = new () => AudioContext;

/** The two notes: an A, then the D above it. Start and length in seconds. */
const NOTES: readonly { hz: number; at: number; lasts: number }[] = [
  { hz: 880, at: 0, lasts: 0.45 },
  { hz: 1174.66, at: 0.22, lasts: 0.6 },
];
/** The loudest a note gets. Soft on purpose: a room screen often plays through big speakers. */
const PEAK = 0.18;

/** `unlock` answers whether sound can play; `ring` plays the chime once and does nothing before a good unlock. */
export function openChime(): { unlock(): boolean; ring(): void } {
  let audio: AudioContext | null = null;

  return {
    unlock() {
      try {
        if (audio === null) {
          const scope = window as Window & { AudioContext?: AudioMaker; webkitAudioContext?: AudioMaker };
          const Maker = scope.AudioContext ?? scope.webkitAudioContext;
          if (Maker === undefined) return false;
          audio = new Maker();
        }
        // A context made or left asleep outside a tap wakes here, inside one.
        if (audio.state === 'suspended') void audio.resume().catch(() => undefined);
        return true;
      } catch {
        audio = null;
        return false;
      }
    },
    ring() {
      const out = audio;
      if (out === null) return;
      try {
        if (out.state === 'suspended') void out.resume().catch(() => undefined);
        const start = out.currentTime + 0.02;
        for (const note of NOTES) {
          const tone = out.createOscillator();
          const level = out.createGain();
          const from = start + note.at;
          tone.type = 'sine';
          tone.frequency.setValueAtTime(note.hz, from);
          level.gain.setValueAtTime(0.0001, from);
          level.gain.exponentialRampToValueAtTime(PEAK, from + 0.03);
          level.gain.exponentialRampToValueAtTime(0.0001, from + note.lasts);
          tone.connect(level);
          level.connect(out.destination);
          tone.start(from);
          tone.stop(from + note.lasts + 0.02);
        }
      } catch {
        // No sound is not a fault: the word "Time" is on the screen either way.
      }
    },
  };
}
