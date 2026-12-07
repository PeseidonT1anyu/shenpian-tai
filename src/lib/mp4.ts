import {
  detectMode,
  emptyTiming,
  presentTimeline,
  type EditEntry,
  type VideoTiming,
} from "./timing";

const CONTAINERS = new Set(["moov", "trak", "edts", "mdia", "minf", "stbl", "dinf", "mvex"]);

type Box = { type: string; content: number; end: number };

type SttsRun = { count: number; delta: number };
type CttsRun = { count: number; offset: number };

type Track = {
  handler: string | null;
  timescale: number | null;
  edits: EditEntry[];
  stts: SttsRun[] | null;
  ctts: CttsRun[] | null;
  codec: string | null;
  width: number | null;
  height: number | null;
};

function fourcc(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
}

function readHeader(view: DataView, pos: number, limit: number): { type: string; headerLen: number; size: number } | null {
  if (pos + 8 > limit) return null;
  let size = view.getUint32(pos);
  const type = fourcc(new Uint8Array(view.buffer, view.byteOffset, view.byteLength), pos + 4);
  let headerLen = 8;
  if (size === 1) {
    if (pos + 16 > limit) return null;
    const big = view.getBigUint64(pos + 8);
    if (big > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("box too large");
    size = Number(big);
    headerLen = 16;
  } else if (size === 0) {
    size = limit - pos;
  }
  if (size < headerLen || pos + size > limit) throw new Error(`坏掉的 ${type} box`);
  return { type, headerLen, size };
}

function walk(view: DataView, start: number, end: number, parent: string, fn: (box: Box, parent: string) => void) {
  let pos = start;
  while (pos + 8 <= end) {
    const header = readHeader(view, pos, end);
    if (!header) break;
    const box: Box = { type: header.type, content: pos + header.headerLen, end: pos + header.size };
    fn(box, parent);
    if (CONTAINERS.has(header.type)) walk(view, box.content, box.end, header.type, fn);
    pos += header.size;
  }
}

function readMvhdTimescale(view: DataView, box: Box): number {
  const version = view.getUint8(box.content);
  const timescaleAt = version === 1 ? box.content + 20 : box.content + 12;
  return view.getUint32(timescaleAt);
}

function readMdhd(view: DataView, box: Box): { timescale: number } {
  const version = view.getUint8(box.content);
  const timescaleAt = version === 1 ? box.content + 20 : box.content + 12;
  return { timescale: view.getUint32(timescaleAt) };
}

function readHandler(view: DataView, box: Box): string {
  return fourcc(new Uint8Array(view.buffer, view.byteOffset, view.byteLength), box.content + 8);
}

function readElst(view: DataView, box: Box): EditEntry[] {
  const version = view.getUint8(box.content);
  const count = view.getUint32(box.content + 4);
  const edits: EditEntry[] = [];
  let o = box.content + 8;
  for (let i = 0; i < count; i++) {
    let segmentDuration: number;
    let mediaTime: number;
    if (version === 1) {
      segmentDuration = Number(view.getBigUint64(o));
      o += 8;
      mediaTime = Number(view.getBigInt64(o));
      o += 8;
    } else {
      segmentDuration = view.getUint32(o);
      o += 4;
      const raw = view.getUint32(o);
      o += 4;
      mediaTime = raw === 0xffffffff ? -1 : raw;
    }
    const rateInt = view.getInt16(o);
    o += 2;
    const rateFrac = view.getInt16(o);
    o += 2;
    edits.push({
      segmentDuration,
      mediaTime,
      mediaRate: rateInt + rateFrac / 65536,
    });
  }
  return edits;
}

function readStts(view: DataView, box: Box): SttsRun[] {
  const count = view.getUint32(box.content + 4);
  const runs: SttsRun[] = [];
  let o = box.content + 8;
  for (let i = 0; i < count; i++) {
    if (o + 8 > box.end) throw new Error("stts 被截断");
    runs.push({ count: view.getUint32(o), delta: view.getUint32(o + 4) });
    o += 8;
  }
  return runs;
}

function readCtts(view: DataView, box: Box): CttsRun[] {
  const version = view.getUint8(box.content);
  const count = view.getUint32(box.content + 4);
  const runs: CttsRun[] = [];
  let o = box.content + 8;
  for (let i = 0; i < count; i++) {
    if (o + 8 > box.end) throw new Error("ctts 被截断");
    const sampleCount = view.getUint32(o);
    const offset = version === 1 ? view.getInt32(o + 4) : view.getUint32(o + 4);
    runs.push({ count: sampleCount, offset });
    o += 8;
  }
  return runs;
}

function readStsd(view: DataView, box: Box): { codec: string | null; width: number | null; height: number | null } {
  const entryCount = view.getUint32(box.content + 4);
  if (entryCount < 1 || box.content + 16 > box.end) return { codec: null, width: null, height: null };
  const entryStart = box.content + 8;
  const entrySize = view.getUint32(entryStart);
  if (entrySize < 8 || entryStart + entrySize > box.end) return { codec: null, width: null, height: null };
  const codec = fourcc(new Uint8Array(view.buffer, view.byteOffset, view.byteLength), entryStart + 4);
  const content = entryStart + 8;
  if (content + 28 > box.end) return { codec, width: null, height: null };
  const width = view.getUint16(content + 24);
  const height = view.getUint16(content + 26);
  return {
    codec,
    width: width > 0 && width < 20000 ? width : null,
    height: height > 0 && height < 20000 ? height : null,
  };
}

function expandSamples(stts: SttsRun[], ctts: CttsRun[] | null): { cts: Float64Array; sampleDuration: Float64Array } | null {
  let total = 0;
  for (const run of stts) total += run.count;
  if (total <= 0) return null;
  if (total > 1_500_000) throw new Error("帧太多，没有建立索引");
  const cts = new Float64Array(total);
  const sampleDuration = new Float64Array(total);
  let i = 0;
  let dts = 0;
  let runIndex = 0;
  let left = ctts && ctts.length ? ctts[0].count : 0;
  let offset = ctts && ctts.length ? ctts[0].offset : 0;
  for (const run of stts) {
    for (let k = 0; k < run.count; k++) {
      if (ctts && ctts.length) {
        while (left === 0 && runIndex + 1 < ctts.length) {
          runIndex += 1;
          left = ctts[runIndex].count;
          offset = ctts[runIndex].offset;
        }
        cts[i] = dts + offset;
        if (left > 0) left -= 1;
      } else {
        cts[i] = dts;
      }
      sampleDuration[i] = run.delta;
      dts += run.delta;
      i += 1;
    }
  }
  return { cts, sampleDuration };
}

function finishTrack(track: Track, movieTimescale: number, sawFragmented: boolean): VideoTiming {
  if (!track.timescale || !track.stts) {
    return emptyTiming(
      sawFragmented
        ? "这是分段 MP4（moof / mvex）。样本时间在分片里，读不到完整帧表，所以不会用假定帧率去编帧号。"
        : "视频轨里没有 stts 时间表，帧号不可靠。",
    );
  }
  const expanded = expandSamples(track.stts, track.ctts);
  if (!expanded) {
    return emptyTiming(
      sawFragmented
        ? "这是分段 MP4。moov 里没有视频样本，帧表在 moof 里。当前不会把播放时间乘一个假定帧率。"
        : "没有读到视频样本，帧号不可靠。",
    );
  }
  const presented = presentTimeline({
    cts: expanded.cts,
    sampleDuration: expanded.sampleDuration,
    edits: track.edits,
    mediaTimescale: track.timescale,
    movieTimescale: movieTimescale || track.timescale,
  });
  if (presented.pts.length === 0) {
    return emptyTiming("编辑列表没有留下任何可呈现的帧，帧号不可靠。");
  }
  const detected = detectMode(presented.pts, presented.dur, track.timescale);
  const notices = [...presented.warnings];
  if (detected.mode === "cfr" && detected.fps && detected.nominalFps) {
    const exact = detected.fps.num / detected.fps.den;
    if (Math.abs(exact - detected.nominalFps) > 1e-6) {
      notices.push(
        `恒定帧率 ${detected.fps.num}/${detected.fps.den}（约 ${exact.toFixed(3)}）。时间码按 ${detected.nominalFps} 帧计数，不是墙钟。t_seconds 用容器里的真实时间戳。`,
      );
    } else {
      notices.push(`恒定 ${detected.nominalFps} fps。时间码由帧序号推出，帧号从 0 开始，按呈现顺序。`);
    }
  } else if (detected.mode === "cfr" && detected.fps) {
    notices.push(
      `恒定帧率 ${detected.fps.num}/${detected.fps.den}，不是整数帧。时间码用每一帧的真实时间（时:分:秒.毫秒），帧号仍是呈现顺序。`,
    );
  } else {
    notices.push("可变帧率。帧号是呈现顺序；每一帧的时间用容器时间戳，没有折成一个固定帧率。");
  }
  const first = presented.pts[0] ?? 0;
  const firstDur = presented.dur[0] || 0.04;
  if (first > firstDur * 0.5) {
    notices.push(
      `第一帧的容器时间戳是 ${first.toFixed(3)} 秒，不是 0。常见原因是文件没有用编辑列表去掉编码器延迟。`,
    );
  }
  const last = presented.pts.length - 1;
  const duration = (presented.pts[last] ?? 0) + (presented.dur[last] ?? 0);
  return {
    reliable: true,
    reason: null,
    codec: track.codec,
    width: track.width,
    height: track.height,
    timescale: track.timescale,
    duration,
    count: presented.pts.length,
    pts: presented.pts,
    dur: presented.dur,
    mode: detected.mode === "unknown" ? "vfr" : detected.mode,
    fps: detected.fps,
    nominalFps: detected.nominalFps,
    notices,
  };
}

export function parseTimingBytes(bytes: Uint8Array): VideoTiming {
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return emptyTiming(
      "这是 WebM / Matroska。容器里没有可直接读取的逐帧时间表，所以不会用假定帧率去换算帧号。播放和按秒备注仍然可用。",
    );
  }
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let moov: Box | null = null;
    let sawMoof = false;
    let pos = 0;
    while (pos + 8 <= bytes.length) {
      const header = readHeader(view, pos, bytes.length);
      if (!header) break;
      if (header.type === "moov") moov = { type: "moov", content: pos + header.headerLen, end: pos + header.size };
      if (header.type === "moof") sawMoof = true;
      pos += header.size;
    }
    if (!moov) return emptyTiming("没有找到 moov。这不像可解析的 MP4 / MOV，帧号不可靠。");

    let movieTimescale = 1000;
    let sawMvex = false;
    const tracks: Track[] = [];
    let current: Track | null = null;
    walk(view, moov.content, moov.end, "moov", (box, parent) => {
      if (box.type === "mvhd" && parent === "moov") movieTimescale = readMvhdTimescale(view, box);
      if (box.type === "mvex") sawMvex = true;
      if (box.type === "trak" && parent === "moov") {
        current = {
          handler: null,
          timescale: null,
          edits: [],
          stts: null,
          ctts: null,
          codec: null,
          width: null,
          height: null,
        };
        tracks.push(current);
        return;
      }
      if (!current) return;
      if (box.type === "hdlr" && parent === "mdia") current.handler = readHandler(view, box);
      if (box.type === "mdhd" && parent === "mdia") current.timescale = readMdhd(view, box).timescale;
      if (box.type === "elst" && parent === "edts") current.edits = readElst(view, box);
      if (box.type === "stts" && parent === "stbl") current.stts = readStts(view, box);
      if (box.type === "ctts" && parent === "stbl") current.ctts = readCtts(view, box);
      if (box.type === "stsd" && parent === "stbl") {
        const visual = readStsd(view, box);
        current.codec = visual.codec;
        current.width = visual.width;
        current.height = visual.height;
      }
    });

    const videos = tracks.filter((track) => track.handler === "vide");
    if (videos.length === 0) return emptyTiming("没有找到视频轨，帧号不可靠。");
    const timing = finishTrack(videos[0], movieTimescale, sawMoof || sawMvex);
    if (videos.length > 1 && timing.reliable) {
      timing.notices = [`文件里有 ${videos.length} 条视频轨，使用第一条${timing.codec ? `（${timing.codec}）` : ""}。`, ...timing.notices];
    }
    return timing;
  } catch (error) {
    const message = error instanceof Error ? error.message : "解析失败";
    return emptyTiming(`读容器失败（${message}）。帧号不可靠，不会用假定帧率顶上。`);
  }
}

async function readRange(file: Blob, start: number, end: number): Promise<Uint8Array> {
  const clamped = Math.max(start, Math.min(end, file.size));
  return new Uint8Array(await file.slice(start, clamped).arrayBuffer());
}

export async function loadTiming(file: Blob): Promise<VideoTiming> {
  const head = await readRange(file, 0, 4);
  if (head.length >= 4 && head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) {
    return parseTimingBytes(head.length === 4 ? new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]) : head);
  }
  let pos = 0;
  let sawMoof = false;
  while (pos + 8 <= file.size) {
    const headerBytes = await readRange(file, pos, pos + 16);
    const view = new DataView(headerBytes.buffer, headerBytes.byteOffset, headerBytes.byteLength);
    let size = view.getUint32(0);
    const type = fourcc(headerBytes, 4);
    let headerLen = 8;
    if (size === 1) {
      if (headerBytes.length < 16) return emptyTiming("文件头不完整，帧号不可靠。");
      const big = view.getBigUint64(8);
      if (big > BigInt(Number.MAX_SAFE_INTEGER)) return emptyTiming("盒子太大，帧号不可靠。");
      size = Number(big);
      headerLen = 16;
    } else if (size === 0) {
      size = file.size - pos;
    }
    if (size < headerLen) return emptyTiming("文件结构损坏，帧号不可靠。");
    if (type === "moof") sawMoof = true;
    if (type === "moov") {
      if (size > 64 * 1024 * 1024) return emptyTiming("moov 超过 64MB，没有建立帧表。");
      const moov = await readRange(file, pos, pos + size);
      const timing = parseTimingBytes(moov);
      if (!timing.reliable && sawMoof && timing.reason && !timing.reason.includes("分段")) {
        return emptyTiming("这是分段 MP4（moof）。帧表不在一个完整的样本表里，不会用假定帧率编帧号。");
      }
      return timing;
    }
    pos += size;
  }
  return emptyTiming("没有找到 moov。这不像可解析的 MP4 / MOV，帧号不可靠。");
}
