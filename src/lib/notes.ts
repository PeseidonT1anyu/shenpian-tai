import type { Note } from "../types";
import { formatClock, formatTimecode, round6, type VideoTiming } from "./timing";

export function newId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function sortNotes(notes: Note[]): Note[] {
  return [...notes].sort((a, b) => {
    const af = a.frame ?? Number.POSITIVE_INFINITY;
    const bf = b.frame ?? Number.POSITIVE_INFINITY;
    if (af !== bf) return af - bf;
    if (a.tSeconds !== b.tSeconds) return a.tSeconds - b.tSeconds;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

export function orderedMarks(inFrame: number | null, outFrame: number | null): { inFrame: number | null; outFrame: number | null } {
  if (inFrame == null || outFrame == null) return { inFrame, outFrame };
  return inFrame <= outFrame ? { inFrame, outFrame } : { inFrame: outFrame, outFrame: inFrame };
}

export function noteTiming(index: number | null, seconds: number, timing: VideoTiming | null): { frame: number | null; timecode: string; tSeconds: number } {
  if (timing?.reliable && index != null && index >= 0 && index < timing.count) {
    return {
      frame: index,
      timecode: formatTimecode(index, timing),
      tSeconds: round6(timing.pts[index] ?? seconds),
    };
  }
  return { frame: null, timecode: formatClock(seconds), tSeconds: round6(seconds) };
}

export function blankNote(timing: VideoTiming | null, index: number | null, seconds: number, marks: { inFrame: number | null; outFrame: number | null }): Note {
  const now = new Date().toISOString();
  const placed = noteTiming(index, seconds, timing);
  const range = timing?.reliable ? orderedMarks(marks.inFrame, marks.outFrame) : { inFrame: null, outFrame: null };
  return {
    id: newId(),
    ...placed,
    inFrame: range.inFrame,
    outFrame: range.outFrame,
    title: "",
    comment: "",
    tags: [],
    category: "画面",
    drawing: [],
    createdAt: now,
    updatedAt: now,
  };
}

export function isEmptyNote(note: Note): boolean {
  return !note.title.trim() && !note.comment.trim() && note.tags.length === 0 && note.drawing.length === 0;
}
