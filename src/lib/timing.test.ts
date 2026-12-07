import { describe, expect, it } from "vitest";
import {
  formatClock,
  formatSmpte,
  frameIndexAtTime,
  nominalIntegerFps,
  presentTimeline,
  seekTimeForFrame,
} from "./timing";

describe("timecode", () => {
  it("counts integer frames instead of multiplying a wall clock", () => {
    expect(formatSmpte(0, 24)).toBe("00:00:00:00");
    expect(formatSmpte(36, 24)).toBe("00:00:01:12");
    expect(formatSmpte(1792, 24)).toBe("00:01:14:16");
    expect(formatSmpte(24, 24)).toBe("00:00:01:00");
  });

  it("formats real timestamps with milliseconds", () => {
    expect(formatClock(0)).toBe("00:00:00.000");
    expect(formatClock(1.5)).toBe("00:00:01.500");
    expect(formatClock(3661.25)).toBe("01:01:01.250");
  });

  it("accepts NTSC-family rates as integer counters and rejects half rates", () => {
    expect(nominalIntegerFps(24, 1)).toBe(24);
    expect(nominalIntegerFps(24000, 1001)).toBe(24);
    expect(nominalIntegerFps(30000, 1001)).toBe(30);
    expect(nominalIntegerFps(25, 2)).toBeNull();
  });
});

describe("presentTimeline", () => {
  it("reorders B-frames by composition time", () => {
    const cts = Float64Array.of(10, 0, 20);
    const sampleDuration = Float64Array.of(10, 10, 10);
    const { pts, order } = presentTimeline({
      cts,
      sampleDuration,
      edits: [],
      mediaTimescale: 10,
      movieTimescale: 1,
    });
    expect(Array.from(order)).toEqual([1, 0, 2]);
    expect(Array.from(pts)).toEqual([0, 1, 2]);
  });

  it("drops samples that sit before the edit list and shifts empty edits", () => {
    const cts = Float64Array.of(0, 10, 20);
    const sampleDuration = Float64Array.of(10, 10, 10);
    const dropped = presentTimeline({
      cts,
      sampleDuration,
      edits: [{ segmentDuration: 2, mediaTime: 10, mediaRate: 1 }],
      mediaTimescale: 10,
      movieTimescale: 1,
    });
    expect(dropped.order).toEqual([1, 2]);
    expect(Array.from(dropped.pts)).toEqual([0, 1]);

    const shifted = presentTimeline({
      cts,
      sampleDuration,
      edits: [
        { segmentDuration: 5, mediaTime: -1, mediaRate: 1 },
        { segmentDuration: 3, mediaTime: 0, mediaRate: 1 },
      ],
      mediaTimescale: 10,
      movieTimescale: 1,
    });
    expect(Array.from(shifted.pts)).toEqual([5, 6, 7]);
  });
});

describe("frame lookup", () => {
  const pts = Float64Array.of(0, 0.5, 1);
  const dur = Float64Array.of(0.5, 0.5, 0.5);

  it("maps a time inside a frame back to that index", () => {
    expect(frameIndexAtTime(pts, 0)).toBe(0);
    expect(frameIndexAtTime(pts, 0.49)).toBe(0);
    expect(frameIndexAtTime(pts, 0.5)).toBe(1);
    expect(frameIndexAtTime(pts, 1.2)).toBe(2);
    const inside = seekTimeForFrame(pts, dur, 1);
    expect(frameIndexAtTime(pts, inside)).toBe(1);
    expect(inside).toBeGreaterThan(pts[1]);
    expect(inside).toBeLessThan(pts[2]);
  });
});
