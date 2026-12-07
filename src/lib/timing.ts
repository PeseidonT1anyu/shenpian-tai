/** Frame index is presentation order. Timecode is derived from that index or from real PTS — never from time × an assumed fps. */

export type Rational = { num: number; den: number };

export type TimingMode = "cfr" | "vfr" | "unknown";

export type VideoTiming = {
  reliable: boolean;
  reason: string | null;
  codec: string | null;
  width: number | null;
  height: number | null;
  timescale: number | null;
  duration: number;
  count: number;
  pts: Float64Array;
  dur: Float64Array;
  mode: TimingMode;
  fps: Rational | null;
  nominalFps: number | null;
  notices: string[];
};

export type EditEntry = {
  /** Movie-timescale units. */
  segmentDuration: number;
  /** Media-timescale units. Negative means an empty edit. */
  mediaTime: number;
  mediaRate: number;
};

export function gcd(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

export function nominalIntegerFps(num: number, den: number): number | null {
  if (!den || !Number.isFinite(num) || !Number.isFinite(den)) return null;
  const fps = num / den;
  const rounded = Math.round(fps);
  if (rounded <= 0 || rounded > 480) return null;
  if (Math.abs(fps - rounded) / rounded < 0.015) return rounded;
  return null;
}

export function emptyTiming(reason: string): VideoTiming {
  return {
    reliable: false,
    reason,
    codec: null,
    width: null,
    height: null,
    timescale: null,
    duration: 0,
    count: 0,
    pts: new Float64Array(),
    dur: new Float64Array(),
    mode: "unknown",
    fps: null,
    nominalFps: null,
    notices: [],
  };
}

export function presentTimeline(input: {
  cts: Float64Array;
  sampleDuration: Float64Array;
  edits: EditEntry[];
  mediaTimescale: number;
  movieTimescale: number;
}): { pts: Float64Array; dur: Float64Array; order: number[]; warnings: string[] } {
  const { cts, sampleDuration, edits, mediaTimescale, movieTimescale } = input;
  const warnings: string[] = [];
  const count = cts.length;
  const order = Array.from({ length: count }, (_, i) => i);
  order.sort((a, b) => cts[a] - cts[b] || a - b);

  type Placed = { index: number; pts: number };
  const placed: Placed[] = [];

  if (edits.length === 0) {
    for (const index of order) {
      placed.push({ index, pts: cts[index] / mediaTimescale });
    }
  } else {
    let timeline = 0;
    for (const edit of edits) {
      const segSeconds = edit.segmentDuration / movieTimescale;
      if (!(edit.mediaTime >= 0)) {
        timeline += segSeconds;
        continue;
      }
      const rate = edit.mediaRate > 0 && Number.isFinite(edit.mediaRate) ? edit.mediaRate : 1;
      if (edit.mediaRate <= 0 || !Number.isFinite(edit.mediaRate)) {
        warnings.push("编辑列表里有无效的播放速率，时间可能对不齐。");
      } else if (Math.abs(rate - 1) > 0.001) {
        warnings.push("编辑列表包含变速，时间已按 media rate 折算。");
      }
      const start = edit.mediaTime;
      const consumed = segSeconds * mediaTimescale * rate;
      const end = start + consumed;
      for (const index of order) {
        const stamp = cts[index];
        if (stamp + 0.5 >= start && stamp < end - 0.5) {
          const pts = timeline + (stamp - start) / mediaTimescale / rate;
          placed.push({ index, pts });
        }
      }
      timeline += segSeconds;
    }
    placed.sort((a, b) => a.pts - b.pts || a.index - b.index);
  }

  const pts = new Float64Array(placed.length);
  const dur = new Float64Array(placed.length);
  const presentedOrder = new Array<number>(placed.length);
  for (let i = 0; i < placed.length; i++) {
    pts[i] = placed[i].pts;
    presentedOrder[i] = placed[i].index;
    if (i > 0) dur[i - 1] = placed[i].pts - placed[i - 1].pts;
  }
  if (placed.length) {
    const last = placed[placed.length - 1].index;
    const own = sampleDuration[last] / mediaTimescale;
    dur[placed.length - 1] = own > 0 ? own : dur.length > 1 ? dur[placed.length - 2] : 0;
  }
  return { pts, dur, order: presentedOrder, warnings };
}

export function detectMode(pts: Float64Array, dur: Float64Array, mediaTimescale: number | null): {
  mode: TimingMode;
  fps: Rational | null;
  nominalFps: number | null;
} {
  if (pts.length === 0) return { mode: "unknown", fps: null, nominalFps: null };
  const base = dur[0] > 0 ? dur[0] : pts.length > 1 ? pts[1] - pts[0] : 0;
  let cfr = base > 0;
  const tol = Math.max(0.0004, Math.abs(base) * 0.01);
  for (let i = 0; i < dur.length; i++) {
    if (Math.abs(dur[i] - base) > tol) {
      cfr = false;
      break;
    }
  }
  if (!cfr || !mediaTimescale) return { mode: cfr ? "cfr" : "vfr", fps: null, nominalFps: null };
  const ticks = Math.round(base * mediaTimescale);
  if (ticks <= 0) return { mode: "vfr", fps: null, nominalFps: null };
  const g = gcd(mediaTimescale, ticks);
  const fps = { num: mediaTimescale / g, den: ticks / g };
  return { mode: "cfr", fps, nominalFps: nominalIntegerFps(fps.num, fps.den) };
}

export function frameIndexAtTime(pts: ArrayLike<number>, time: number): number {
  const n = pts.length;
  if (n === 0) return -1;
  let lo = 0;
  let hi = n - 1;
  let ans = 0;
  const eps = 0.0005;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (pts[mid] <= time + eps) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

/** A time strictly inside the frame, so a decoder seek is less likely to show the previous picture. */
export function seekTimeForFrame(pts: ArrayLike<number>, dur: ArrayLike<number>, index: number, frac = 0.45): number {
  const start = pts[index] ?? 0;
  const own = dur[index] > 0 ? dur[index] : 1 / 24;
  const next = index + 1 < pts.length ? pts[index + 1] : start + own;
  const span = Math.max(0.0002, next - start);
  const max = next - Math.min(span * 0.08, 0.001);
  let t = start + span * frac;
  if (t > max) t = max;
  if (t < start) t = start;
  return Math.max(0, t);
}

export function pad(n: number, width = 2): string {
  return String(Math.max(0, Math.floor(n))).padStart(width, "0");
}

/** Non-drop frame-count timecode. `fps` is the integer counter, not necessarily wall-clock fps. */
export function formatSmpte(index: number, fps: number): string {
  const rate = Math.max(1, Math.round(fps));
  const ff = ((index % rate) + rate) % rate;
  const total = Math.floor(index / rate);
  const ss = total % 60;
  const mm = Math.floor(total / 60) % 60;
  const hh = Math.floor(total / 3600);
  const fw = rate >= 100 ? 3 : 2;
  return `${pad(hh)}:${pad(mm)}:${pad(ss)}:${pad(ff, fw)}`;
}

export function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds)) return "00:00:00.000";
  const sign = seconds < 0 ? "-" : "";
  const ms = Math.round(Math.abs(seconds) * 1000);
  const hh = Math.floor(ms / 3_600_000);
  const mm = Math.floor(ms / 60_000) % 60;
  const ss = Math.floor(ms / 1000) % 60;
  const milli = ms % 1000;
  return `${sign}${pad(hh)}:${pad(mm)}:${pad(ss)}.${pad(milli, 3)}`;
}

export function formatTimecode(index: number, timing: VideoTiming): string {
  if (!timing.reliable || index < 0 || index >= timing.count) return "—";
  if (timing.mode === "cfr" && timing.nominalFps) return formatSmpte(index, timing.nominalFps);
  return formatClock(timing.pts[index] ?? 0);
}

export function round6(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 1e6) / 1e6;
}

export function fpsLabel(timing: VideoTiming): string {
  if (!timing.reliable) return "帧率未知";
  if (timing.mode === "vfr" || !timing.fps) return "可变帧率";
  const exact = timing.fps.num / timing.fps.den;
  if (timing.nominalFps && Math.abs(exact - timing.nominalFps) > 1e-6) {
    return `${timing.fps.num}/${timing.fps.den}`;
  }
  if (timing.fps.den === 1) return `${timing.fps.num} fps`;
  return `${timing.fps.num}/${timing.fps.den} fps`;
}
