import { unzipSync, strFromU8 } from "fflate";
import { describe, expect, it } from "vitest";
import type { Note } from "../types";
import { buildPacket, zipPacket } from "./exportPacket";
import type { VideoTiming } from "./timing";

function cfr24(count = 48): VideoTiming {
  const pts = new Float64Array(count);
  const dur = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    pts[i] = i / 24;
    dur[i] = 1 / 24;
  }
  return {
    reliable: true,
    reason: null,
    codec: "avc1",
    width: 256,
    height: 64,
    timescale: 12288,
    duration: count / 24,
    count,
    pts,
    dur,
    mode: "cfr",
    fps: { num: 24, den: 1 },
    nominalFps: 24,
    notices: [],
  };
}

function note(partial: Partial<Note> & Pick<Note, "id" | "frame" | "timecode" | "tSeconds">): Note {
  return {
    inFrame: null,
    outFrame: null,
    title: "",
    comment: "",
    tags: [],
    category: "画面",
    drawing: [],
    createdAt: "2026-12-07T00:00:00.000Z",
    updatedAt: "2026-12-07T00:00:00.000Z",
    ...partial,
  };
}

describe("buildPacket", () => {
  it("writes play order, smpte headings, and matching still paths", () => {
    const later = note({
      id: "b",
      frame: 36,
      timecode: "00:00:01:12",
      tSeconds: 1.5,
      title: "脸部过曝",
      comment: "左边脸颊压一点。",
      tags: ["曝光"],
      category: "画面",
      inFrame: 32,
      outFrame: 40,
      drawing: [{ tool: "rect", color: "#ff3b30", width: 0.005, x: 0.1, y: 0.2, w: 0.3, h: 0.2 }],
    });
    const earlier = note({
      id: "a",
      frame: 10,
      timecode: "00:00:00:10",
      tSeconds: 10 / 24,
      title: "开场",
      comment: "字幕晚了。",
      category: "字幕",
    });
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const packet = buildPacket({
      videoName: "demo.mp4",
      videoSize: 100,
      videoLastModified: 1,
      timing: cfr24(),
      duration: 2,
      notes: [later, earlier],
      stills: new Map([["b", jpeg]]),
    });
    expect(packet.markdown).toContain("## 00:00:00:10  (frame 10)");
    expect(packet.markdown).toContain("## 00:00:01:12  (frame 36)");
    expect(packet.markdown.indexOf("frame 10")).toBeLessThan(packet.markdown.indexOf("frame 36"));
    expect(packet.markdown).toContain("范围：入点 00:00:01:08 (frame 32) → 出点 00:00:01:16 (frame 40)");
    expect(packet.document.video).toBe("demo.mp4");
    expect(packet.document.fps).toBe(24);
    expect(packet.document.notes.map((item) => item.frame)).toEqual([10, 36]);
    expect(packet.document.notes[1].screenshot).toBe("frames/frame_000036.jpg");
    expect(packet.document.notes[1].drawing?.[0].tool).toBe("rect");
    expect(packet.document.notes[0].screenshot).toBeUndefined();
    expect(packet.files["frames/frame_000036.jpg"]).toBe(jpeg);

    const unzipped = unzipSync(zipPacket(packet.files));
    expect(strFromU8(unzipped["review.md"])).toContain("(frame 36)");
    expect(JSON.parse(strFromU8(unzipped["review.json"])).notes[1].t_seconds).toBe(1.5);
  });

  it("leaves fps and frame empty when timing is not reliable", () => {
    const packet = buildPacket({
      videoName: "clip.webm",
      videoSize: 10,
      videoLastModified: 1,
      timing: {
        reliable: false,
        reason: "WebM",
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
      },
      duration: 3.25,
      notes: [note({ id: "t", frame: null, timecode: "00:00:03.250", tSeconds: 3.25, title: "这里", comment: "听不清" })],
      stills: null,
    });
    expect(packet.document.fps).toBeNull();
    expect(packet.document.notes[0].frame).toBeNull();
    expect(packet.markdown).toContain("## 00:00:03.250  （帧号不可靠）");
    expect(packet.markdown).not.toContain("(frame ");
    expect(packet.files["frames/frame_000000.jpg"]).toBeUndefined();
  });
});
