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

// `SongSection.label` is only a repetition label (A/B/C...), not a real
// intro/verse/chorus classification - detecting those from audio/lyrics is
// out of scope for a rule-based system (see song-structure.ts). As a
// defensible stand-in, the section that repeats most often is treated as
// chorus-like (denser/louder) and a first section that never repeats is
// treated as intro-like (sparser/quieter); every other section stays at the
// normal density. This only applies to "normal" density bars - "sparse" is
// already a deliberately minimal feel and isn't thinned out further.
const SECTION_ROLE_VELOCITY_DELTA = { chorus: 8, intro: -10 } as const;
const MAX_VELOCITY = 127;

export interface DrumArrangementOptions {
  /** "sparse" drops to a half-time feel (kick on 1 only, snare on 3 only, quarter-note hi-hat) for e.g. a ballad. */
  density?: "normal" | "sparse";
  /**
   * Song structure (same bar indexing as `chords`, one chord per bar). When given, the last bar of
   * each section gets a snare-roll fill on its last beat instead of the usual pattern there, and
   * "normal"-density bars get a chorus-like/intro-like density nudge based on the section's
   * repetition role (see SECTION_ROLE_VELOCITY_DELTA above).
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
  const sections = options.sections ?? [];
  const fillBarIndices = sectionEndBarIndices(sections);
  const sectionRoles = classifySectionRoles(sections);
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

    const role = sectionRoles.get(barIndex);
    const velocity = scaleVelocityForRole(role);

    notes.push(hit(KICK_PITCH, chord.startBeat, velocity.kick));
    if (role !== "intro") {
      notes.push(hit(KICK_PITCH, chord.startBeat + quarter * 2, velocity.kick));
    }
    notes.push(hit(SNARE_PITCH, chord.startBeat + quarter, velocity.snare));

    const useEighthHihat =
      role === "chorus" || (role !== "intro" && (!options.melody || melodyNoteCountInBar(options.melody, chord) > MELODY_DENSITY_EIGHTH_HIHAT_THRESHOLD));

    if (useEighthHihat) {
      for (let eighthIndex = 0; eighthIndex < 6; eighthIndex++) {
        notes.push(hit(CLOSED_HIHAT_PITCH, chord.startBeat + eighthIndex * eighth, velocity.hihat));
      }
    } else {
      for (let quarterIndex = 0; quarterIndex < 3; quarterIndex++) {
        notes.push(hit(CLOSED_HIHAT_PITCH, chord.startBeat + quarterIndex * quarter, velocity.hihat));
      }
    }

    if (isFillBar) {
      pushFill(notes, chord.startBeat + quarter * 3, quarter);
    } else {
      notes.push(hit(SNARE_PITCH, chord.startBeat + quarter * 3, velocity.snare));
      notes.push(hit(CLOSED_HIHAT_PITCH, chord.startBeat + quarter * 3, velocity.hihat));
      if (useEighthHihat) {
        notes.push(hit(CLOSED_HIHAT_PITCH, chord.startBeat + quarter * 3 + eighth, velocity.hihat));
      }
    }
  });

  return notes;
}

/**
 * Assigns each bar index a repetition-based role - "intro" for the song's
 * first section (always, by position), "chorus" for the most-repeated
 * section among the rest - or no entry at all for every other bar (normal
 * density, unaffected). The first section is always "intro" rather than
 * "chorus" even if its own label happens to repeat the most (e.g. an A/B/A/A
 * structure): "chorus" is chosen only among labels other than the first
 * section's, so the two roles never collide on the same section.
 */
function classifySectionRoles(sections: SongSection[]): Map<number, "intro" | "chorus"> {
  const roles = new Map<number, "intro" | "chorus">();
  if (sections.length === 0) return roles;

  const firstSection = sections[0];
  const occurrenceCounts = new Map<string, number>();
  for (const section of sections) {
    if (section === firstSection) continue;
    occurrenceCounts.set(section.label, (occurrenceCounts.get(section.label) ?? 0) + 1);
  }

  let mostRepeatedLabel: string | undefined;
  let mostRepeatedCount = 1;
  for (const [label, count] of occurrenceCounts) {
    if (count > mostRepeatedCount) {
      mostRepeatedCount = count;
      mostRepeatedLabel = label;
    }
  }

  for (const section of sections) {
    const role = section === firstSection ? "intro" : section.label === mostRepeatedLabel ? "chorus" : undefined;
    if (role === undefined) continue;

    for (let barIndex = section.startBarIndex; barIndex < section.startBarIndex + section.barCount; barIndex++) {
      roles.set(barIndex, role);
    }
  }

  return roles;
}

function scaleVelocityForRole(role: "intro" | "chorus" | undefined): { kick: number; snare: number; hihat: number } {
  const delta = role === undefined ? 0 : SECTION_ROLE_VELOCITY_DELTA[role];
  if (delta === 0) return VELOCITY;
  return {
    kick: clampVelocity(VELOCITY.kick + delta),
    snare: clampVelocity(VELOCITY.snare + delta),
    hihat: clampVelocity(VELOCITY.hihat + delta),
  };
}

function clampVelocity(velocity: number): number {
  return Math.max(0, Math.min(MAX_VELOCITY, velocity));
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
