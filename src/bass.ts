import type { ChordEvent, NoteEvent } from "@hum2music/core";
import { parseChordSymbol, pitchClassOf } from "@hum2music/music-theory";
import { KICK_PITCH } from "./drums.ts";
import type { ArrangementContext, InstrumentArranger } from "./types.ts";

const ROOT_OCTAVE_BASE_PITCH = 36; // the C in "C2", i.e. lowestPitchInOctave(0, ...) = 36
const VELOCITY = 75;
const APPROACH_VELOCITY = 65;

export interface BassArrangementOptions {
  /**
   * The drum track already generated for this song (see generateDrumArrangement). When given,
   * the bass's root hits land on that bar's actual kick onsets instead of assuming kicks always
   * fall on beats 1 and 3 - e.g. a sparse-density or intro-role bar whose drum part only kicks
   * on beat 1 gets a bass note held through beat 3 rather than a second, unsupported kick-sync hit.
   * Omitted entirely: falls back to the original beats-1-and-3 assumption (PRD §9.3).
   */
  drumNotes?: NoteEvent[];
}

/**
 * Root-driven bass: holds the chord root through its kick-synced anchor
 * beats (beats 1 and 3 by default, or the drum track's actual kick onsets
 * when `drumNotes` is given), then on beat 4 plays a chromatic approach note
 * into the next chord's root (or holds the root again on the final bar).
 */
export function generateBassArrangement(chords: ChordEvent[], options: BassArrangementOptions = {}): NoteEvent[] {
  const notes: NoteEvent[] = [];

  chords.forEach((chord, index) => {
    const parsed = parseChordSymbol(chord.symbol);
    if (!parsed) return;

    const quarter = chord.durationBeats / 4;
    const rootPitch = lowestPitchInOctave(parsed.root);
    const approachBeat = chord.startBeat + quarter * 3;
    const kickAnchors = kickAnchorOffsets(options.drumNotes, chord);
    const anchors = kickAnchors && kickAnchors.length > 0 ? kickAnchors : [0, quarter * 2];

    anchors.forEach((anchorOffset, anchorIndex) => {
      const nextAnchorOffset = anchors[anchorIndex + 1] ?? quarter * 3;
      notes.push(note(rootPitch, chord.startBeat + anchorOffset, nextAnchorOffset - anchorOffset, VELOCITY));
    });

    const nextChord = chords[index + 1];
    const nextParsed = nextChord ? parseChordSymbol(nextChord.symbol) : null;
    const lastBeatPitch = nextParsed ? lowestPitchInOctave(nextParsed.root) - 1 : rootPitch;
    const lastBeatVelocity = nextParsed ? APPROACH_VELOCITY : VELOCITY;

    notes.push(note(lastBeatPitch, approachBeat, quarter, lastBeatVelocity));
  });

  return notes;
}

/**
 * The kick drum's onset beats within this bar, relative to the bar's start
 * and deduplicated (e.g. [0, 2] for a normal-density bar's beats 1 and 3).
 * Excludes any kick at or after the beat-4 approach note's own slot, since
 * that slot is always a chromatic approach tone, never a kick-synced root -
 * a kick landing there would otherwise produce two overlapping bass notes.
 * Returns undefined when no drum track was given, so the caller can fall
 * back to the default beats-1-and-3 assumption.
 */
function kickAnchorOffsets(drumNotes: NoteEvent[] | undefined, chord: ChordEvent): number[] | undefined {
  if (!drumNotes) return undefined;

  const barEnd = chord.startBeat + chord.durationBeats;
  const approachOffset = (chord.durationBeats / 4) * 3;
  const offsets = drumNotes
    .filter((drumNote) => drumNote.pitch === KICK_PITCH && drumNote.startBeat >= chord.startBeat && drumNote.startBeat < barEnd)
    .map((drumNote) => drumNote.startBeat - chord.startBeat)
    .filter((offset) => offset < approachOffset);

  return [...new Set(offsets)].sort((a, b) => a - b);
}

function lowestPitchInOctave(pitchClass: number): number {
  return ROOT_OCTAVE_BASE_PITCH + pitchClassOf(pitchClass);
}

function note(pitch: number, startBeat: number, durationBeats: number, velocity: number): NoteEvent {
  return { pitch, startBeat, durationBeats, velocity };
}

export const bassArranger: InstrumentArranger = {
  generate: (context: ArrangementContext) => generateBassArrangement(context.chords),
};
