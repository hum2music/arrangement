import type { ChordEvent, NoteEvent, SongSection } from "@hum2music/core";
import type { ArrangementContext, InstrumentArranger } from "./types.ts";

/** General MIDI percussion map note numbers. */
export const KICK_PITCH = 36;
export const SNARE_PITCH = 38;
export const CLOSED_HIHAT_PITCH = 42;

const HIT_DURATION_BEATS = 0.1;
// Toned down from an earlier 100/95/70: at those levels the drums read as
// louder and more constant than the rest of a typical mix, since this
// pattern repeats unvaried for the whole song (no fills/section dynamics
// yet - see tasks/STATUS.md). The hi-hat drops the most since it's the one
// part playing on every eighth note, so it's the most audibly "continuous".
const VELOCITY = { kick: 85, snare: 80, hihat: 55 };

// A fill replaces the last beat of a phrase-ending bar with a four-note
// snare roll that crescendos into the next section, instead of the usual
// single snare hit / hi-hat eighths on that beat (PRD §10.3's "fill
// insertion at phrase boundaries"). Velocities are chosen to end above the
// normal snare velocity (building into the downbeat) without exceeding the
// MIDI max.
const FILL_HITS_PER_BEAT = 4;
const FILL_VELOCITIES = [60, 72, 84, 96];

// A "normal"-density bar's hi-hat follows the melody's note density in
// that bar instead of always subdividing into eighths (PRD §10.3's "hi-hat
// density increase/decrease per melody rhythm density"): a bar the melody
// moves through sparsely (few onsets, e.g. mostly held/long notes) gets
// quarter-note hi-hat instead, so the drums don't sound busier than what
// they're accompanying. Proposed threshold, unvalidated against real
// recordings like the other arrangement constants in this file.
const MELODY_DENSITY_EIGHTH_HIHAT_THRESHOLD = 4;

export interface DrumArrangementOptions {
  /** "sparse" drops to a half-time feel (kick on 1 only, snare on 3 only, quarter-note hi-hat) for e.g. a ballad. */
  density?: "normal" | "sparse";
  /**
   * Song structure (same bar indexing as `chords`, one chord per bar). When given, the last bar of
   * each section gets a snare-roll fill on its last beat instead of the usual pattern there.
   */
  sections?: SongSection[];
  /**
   * The melody being accompanied. When given, a "normal"-density bar whose
   * melody note count is at or below MELODY_DENSITY_EIGHTH_HIHAT_THRESHOLD
   * gets quarter-note hi-hat instead of eighth-note. Omitted entirely:
   * every "normal" bar keeps the original always-eighth-note behavior.
   */
  melody?: NoteEvent[];
}

/**
 * One bar of the basic 4/4 backbeat per bar (kick on 1 & 3, snare on 2 & 4,
 * eighth-note closed hi-hat throughout), per PRD §10.3's example pattern.
 * `density: "sparse"` drops to a half-time feel; `sections` adds a fill on
 * the last beat of each section's final bar.
 */
export function generateDrumArrangement(chords: ChordEvent[], options: DrumArrangementOptions = {}): NoteEvent[] {
  const density = options.density ?? "normal";
  const fillBarIndices = sectionEndBarIndices(options.sections ?? []);
  const notes: NoteEvent[] = [];

  chords.forEach((chord, barIndex) => {
    const quarter = chord.durationBeats / 4;
    const eighth = quarter / 2;
    const isFillBar = fillBarIndices.has(barIndex);

    if (density === "sparse") {
      notes.push(hit(KICK_PITCH, chord.startBeat, VELOCITY.kick));
      for (let quarterIndex = 0; quarterIndex < 3; quarterIndex++) {
        notes.push(hit(CLOSED_HIHAT_PITCH, chord.startBeat + quarterIndex * quarter, VELOCITY.hihat));
      }
      if (isFillBar) {
        pushFill(notes, chord.startBeat + quarter * 3, quarter);
      } else {
        notes.push(hit(SNARE_PITCH, chord.startBeat + quarter * 2, VELOCITY.snare));
        notes.push(hit(CLOSED_HIHAT_PITCH, chord.startBeat + quarter * 3, VELOCITY.hihat));
      }
      return;
    }

    notes.push(hit(KICK_PITCH, chord.startBeat, VELOCITY.kick));
    notes.push(hit(KICK_PITCH, chord.startBeat + quarter * 2, VELOCITY.kick));
    notes.push(hit(SNARE_PITCH, chord.startBeat + quarter, VELOCITY.snare));

    const useEighthHihat = !options.melody || melodyNoteCountInBar(options.melody, chord) > MELODY_DENSITY_EIGHTH_HIHAT_THRESHOLD;

    if (useEighthHihat) {
      for (let eighthIndex = 0; eighthIndex < 6; eighthIndex++) {
        notes.push(hit(CLOSED_HIHAT_PITCH, chord.startBeat + eighthIndex * eighth, VELOCITY.hihat));
      }
    } else {
      for (let quarterIndex = 0; quarterIndex < 3; quarterIndex++) {
        notes.push(hit(CLOSED_HIHAT_PITCH, chord.startBeat + quarterIndex * quarter, VELOCITY.hihat));
      }
    }

    if (isFillBar) {
      pushFill(notes, chord.startBeat + quarter * 3, quarter);
    } else {
      notes.push(hit(SNARE_PITCH, chord.startBeat + quarter * 3, VELOCITY.snare));
      notes.push(hit(CLOSED_HIHAT_PITCH, chord.startBeat + quarter * 3, VELOCITY.hihat));
      if (useEighthHihat) {
        notes.push(hit(CLOSED_HIHAT_PITCH, chord.startBeat + quarter * 3 + eighth, VELOCITY.hihat));
      }
    }
  });

  return notes;
}

/** How many melody notes have their onset within this bar (the chord's beat span). */
function melodyNoteCountInBar(melody: NoteEvent[], chord: ChordEvent): number {
  const barEnd = chord.startBeat + chord.durationBeats;
  return melody.filter((note) => note.startBeat >= chord.startBeat && note.startBeat < barEnd).length;
}

/** The last bar index of every section, i.e. the bar right before each phrase boundary. */
function sectionEndBarIndices(sections: SongSection[]): Set<number> {
  return new Set(sections.filter((section) => section.barCount > 0).map((section) => section.startBarIndex + section.barCount - 1));
}

function pushFill(notes: NoteEvent[], beatStart: number, beatDuration: number): void {
  const sixteenth = beatDuration / FILL_HITS_PER_BEAT;
  for (let i = 0; i < FILL_HITS_PER_BEAT; i++) {
    notes.push(hit(SNARE_PITCH, beatStart + i * sixteenth, FILL_VELOCITIES[i] ?? VELOCITY.snare));
  }
}

function hit(pitch: number, startBeat: number, velocity: number): NoteEvent {
  return { pitch, startBeat, durationBeats: HIT_DURATION_BEATS, velocity };
}

export const drumsArranger: InstrumentArranger = {
  generate: (context: ArrangementContext) => generateDrumArrangement(context.chords),
};
