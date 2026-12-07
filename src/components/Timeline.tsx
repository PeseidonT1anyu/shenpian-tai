import { useRef } from "react";
import { sortNotes } from "../lib/notes";
import { formatTimecode, frameIndexAtTime, type VideoTiming } from "../lib/timing";
import type { Note } from "../types";

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function Timeline({
  duration,
  playhead,
  timing,
  notes,
  selectedId,
  inFrame,
  outFrame,
  onSeekFrame,
  onSeekTime,
  onSelect,
}: {
  duration: number;
  playhead: number;
  timing: VideoTiming | null;
  notes: Note[];
  selectedId: string | null;
  inFrame: number | null;
  outFrame: number | null;
  onSeekFrame: (index: number) => void;
  onSeekTime: (seconds: number) => void;
  onSelect: (id: string) => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const span = duration > 0 ? duration : 1;
  const timeAt = (frame: number | null, fallback: number) => {
    if (frame != null && timing?.reliable && timing.pts[frame] != null) return timing.pts[frame];
    return fallback;
  };
  const leftOf = (seconds: number) => `${clamp01(seconds / span) * 100}%`;

  function seekAt(clientX: number) {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const ratio = clamp01((clientX - rect.left) / rect.width);
    const seconds = ratio * span;
    if (timing?.reliable && timing.count > 0) onSeekFrame(frameIndexAtTime(timing.pts, Math.min(seconds, timing.pts[timing.count - 1] ?? seconds)));
    else onSeekTime(seconds);
  }

  const markIn = timeAt(inFrame, -1);
  const markOut = timeAt(outFrame, -1);
  const rangeStart = inFrame != null && outFrame != null ? Math.min(markIn, markOut) : markIn >= 0 ? markIn : markOut;
  const rangeEnd = inFrame != null && outFrame != null ? Math.max(markIn, markOut) : rangeStart;

  return (
    <div className="timeline">
      <div
        className="track"
        ref={trackRef}
        data-testid="timeline"
        role="slider"
        aria-label="时间线"
        aria-valuemin={0}
        aria-valuemax={Math.round(span * 1000)}
        aria-valuenow={Math.round(playhead * 1000)}
        tabIndex={0}
        onPointerDown={(event) => {
          if ((event.target as HTMLElement).closest(".pin")) return;
          seekAt(event.clientX);
        }}
      >
        {rangeStart >= 0 && rangeEnd >= rangeStart && (
          <div className="range" style={{ left: leftOf(rangeStart), width: `${Math.max(0.4, ((rangeEnd - rangeStart) / span) * 100)}%` }} />
        )}
        {sortNotes(notes).map((note) => {
          if (note.inFrame == null || note.outFrame == null || !timing?.reliable) return null;
          const start = Math.min(timeAt(note.inFrame, note.tSeconds), timeAt(note.outFrame, note.tSeconds));
          const end = Math.max(timeAt(note.inFrame, note.tSeconds), timeAt(note.outFrame, note.tSeconds));
          return <div key={`${note.id}-range`} className="note-range" style={{ left: leftOf(start), width: `${Math.max(0.3, ((end - start) / span) * 100)}%` }} />;
        })}
        <div className="playhead" style={{ left: leftOf(playhead) }} />
        {sortNotes(notes).map((note) => (
          <button
            key={note.id}
            type="button"
            className={note.id === selectedId ? "pin on" : "pin"}
            style={{ left: leftOf(note.frame != null ? timeAt(note.frame, note.tSeconds) : note.tSeconds) }}
            title={note.title || note.timecode}
            onClick={(event) => {
              event.stopPropagation();
              onSelect(note.id);
            }}
          />
        ))}
      </div>
      <div className="timeline-scale">
        <span>{timing?.reliable && timing.count ? formatTimecode(0, timing) : "00:00:00.000"}</span>
        <span>{timing?.reliable ? `${timing.count} 帧` : "按媒体时间"}</span>
        <span>{span >= 1 ? `${span.toFixed(2)} 秒` : "—"}</span>
      </div>
    </div>
  );
}
