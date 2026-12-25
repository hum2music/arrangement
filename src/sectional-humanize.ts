import type { NoteEvent, SongSection } from "@hum2music/core";
import { deriveSectionalHumanizeAmount, humanizeDrumTrack, humanizeMelody } from "@hum2music/expression";

const BEATS_PER_BAR = 4;

export interface SectionalHumanizeOptions {
  baseAmount: number;
  seed: number;
  bpm: number;
  instrument: string;
}

/**
 * Drums get computeDrumHumanization's per-hit timing/velocity/swing model
 * (via humanizeDrumTrack) instead of humanizeMelody's generic pipeline -
 * articulation/dynamic-arc/vibrato don't apply to a short percussion hit.
 * `barIndex` (when humanizing one bar out of a larger track) is passed
 * through so a repeating drum pattern doesn't draw identical jitter on
 * every repeat - humanizeMelody has the same bar-reseeding limitation
 * (documented on `applySectionalHumanization` below), but a drum pattern
 * being identical bar-to-bar makes the correlation far more audible than
 * it is for a melody, where each bar's notes already differ.
 */
function humanizeTrack(
  notes: NoteEvent[],
  options: SectionalHumanizeOptions & { humanizeAmount: number; barIndex?: number },
): NoteEvent[] {
  if (options.instrument === "drums") {
    return humanizeDrumTrack(notes, {
      humanizeAmount: options.humanizeAmount,
      seed: options.seed,
      barIndex: options.barIndex,
    });
  }
  return humanizeMelody(notes, {
    seed: options.seed,
    humanizeAmount: options.humanizeAmount,
    bpm: options.bpm,
    instrument: options.instrument,
  });
}

/**
 * Humanizes a track bar-by-bar, varying intensity by song section (via
 * deriveSectionalHumanizeAmount) instead of applying one flat amount to
 * the whole track. Note: for instruments other than drums, each bar
 * re-seeds its own random stream from the same track sub-seed, so notes
 * at the same position-within-bar across different bars can draw
 * correlated (not fully independent) jitter — still fully
 * deterministic/reproducible, just less varied than a single continuous
 * stream would be. Documented tradeoff, not a bug. Drums avoid this via
 * `barIndex` (see `humanizeTrack` above).
 */
export function applySectionalHumanization(
  notes: NoteEvent[],
  sections: SongSection[],
  options: SectionalHumanizeOptions,
): NoteEvent[] {
  if (options.baseAmount <= 0) return notes;
  if (sections.length === 0) {
    return humanizeTrack(notes, { ...options, humanizeAmount: options.baseAmount });
  }

  const notesByBar = new Map<number, NoteEvent[]>();
  for (const note of notes) {
    const barIndex = Math.floor(note.startBeat / BEATS_PER_BAR);
    const bucket = notesByBar.get(barIndex) ?? [];
    bucket.push(note);
    notesByBar.set(barIndex, bucket);
  }

  const result: NoteEvent[] = [];
  for (const [barIndex, barNotes] of notesByBar) {
    const amount = deriveSectionalHumanizeAmount(options.baseAmount, sections, barIndex);
    result.push(...humanizeTrack(barNotes, { ...options, humanizeAmount: amount, barIndex }));
  }

  return result;
}
