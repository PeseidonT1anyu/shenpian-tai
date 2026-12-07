import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadTiming, parseTimingBytes } from "./mp4";
import { round6 } from "./timing";

function bytes(name: string): Uint8Array {
  return new Uint8Array(readFileSync(new URL(`../../fixtures/${name}`, import.meta.url)));
}

function snapshot(name: string): { pts: number; dur: number }[] {
  const text = readFileSync(new URL(`../../fixtures/${name}`, import.meta.url), "utf8").trim();
  return text.split(/\n/).map((line) => {
    const [pts, dur] = line.split(",");
    return { pts: Number(pts), dur: Number(dur) };
  });
}

function fileFrom(name: string, type: string) {
  const data = bytes(name);
  const copy = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
  return new File([copy], name, { type });
}

async function expectMatches(fileName: string, ptsName: string) {
  const file = fileFrom(fileName, "video/mp4");
  const timing = await loadTiming(file);
  const parsed = parseTimingBytes(bytes(fileName));
  const expected = snapshot(ptsName);
  expect(timing.reliable, timing.reason ?? "").toBe(true);
  expect(parsed.reliable, parsed.reason ?? "").toBe(true);
  expect(timing.count).toBe(expected.length);
  expect(parsed.count).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) {
    expect(round6(timing.pts[i])).toBeCloseTo(expected[i].pts, 4);
    expect(round6(timing.dur[i])).toBeCloseTo(expected[i].dur, 4);
    expect(round6(parsed.pts[i])).toBeCloseTo(expected[i].pts, 4);
  }
  return timing;
}

describe("mp4 frame table", () => {
  it("matches ffprobe for 24 fps with B-frames and an edit list", async () => {
    const timing = await expectMatches("cfr24-bframes.mp4", "cfr24-bframes.pts.csv");
    expect(timing.mode).toBe("cfr");
    expect(timing.fps).toEqual({ num: 24, den: 1 });
    expect(timing.nominalFps).toBe(24);
    expect(timing.codec).toBe("avc1");
    expect(timing.width).toBe(256);
    expect(timing.height).toBe(64);
    expect(timing.pts[0]).toBeCloseTo(0, 5);
  });

  it("reads a faststart file the same way", async () => {
    await expectMatches("faststart.mp4", "faststart.pts.csv");
  });

  it("keeps 24000/1001 as a rational rate and a 24-frame timecode counter", async () => {
    const timing = await expectMatches("ntsc-23976.mp4", "ntsc-23976.pts.csv");
    expect(timing.mode).toBe("cfr");
    expect(timing.fps).toEqual({ num: 24000, den: 1001 });
    expect(timing.nominalFps).toBe(24);
    expect(timing.notices.some((note) => note.includes("24"))).toBe(true);
  });

  it("does not shift a file without an edit list back to zero", async () => {
    const timing = await expectMatches("no-edit-list.mp4", "no-edit-list.pts.csv");
    expect(timing.pts[0]).toBeGreaterThan(0.05);
    expect(timing.nominalFps).toBe(25);
  });

  it("marks variable frame spacing as VFR and still keeps an index", async () => {
    const timing = await expectMatches("vfr.mp4", "vfr.pts.csv");
    expect(timing.mode).toBe("vfr");
    expect(timing.fps).toBeNull();
    expect(timing.nominalFps).toBeNull();
    expect(timing.count).toBeGreaterThan(1);
    expect(timing.notices.some((note) => note.includes("可变帧率"))).toBe(true);
  });

  it("uses the video track when audio is present", async () => {
    const timing = await expectMatches("with-audio.mp4", "with-audio.pts.csv");
    expect(timing.count).toBe(24);
    expect(timing.nominalFps).toBe(24);
  });

  it("refuses to invent frames for fragmented MP4 and WebM", async () => {
    const frag = await loadTiming(fileFrom("fragmented.mp4", "video/mp4"));
    expect(frag.reliable).toBe(false);
    expect(frag.count).toBe(0);
    expect(frag.fps).toBeNull();
    expect(frag.reason).toMatch(/分段|moof|不可靠/);

    const webm = await loadTiming(fileFrom("vp9.webm", "video/webm"));
    expect(webm.reliable).toBe(false);
    expect(webm.count).toBe(0);
    expect(webm.fps).toBeNull();
    expect(webm.reason).toMatch(/WebM|Matroska/);
  });
});
