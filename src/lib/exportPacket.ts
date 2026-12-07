import { strToU8, zipSync } from "fflate";
import type { Note, Stroke } from "../types";
import { sortNotes } from "./notes";
import { formatTimecode, fpsLabel, round6, type VideoTiming } from "./timing";

export type ReviewNoteJson = {
  id: string;
  frame: number | null;
  timecode: string;
  t_seconds: number;
  in_frame: number | null;
  out_frame: number | null;
  title: string;
  comment: string;
  tags: string[];
  category: string;
  drawing?: Stroke[];
  screenshot?: string;
};

export type ReviewDocument = {
  video: string;
  fps: number | null;
  fps_rational: { num: number; den: number } | null;
  timecode_fps: number | null;
  timing: VideoTiming["mode"];
  duration: number;
  frame_count: number;
  codec: string | null;
  width: number | null;
  height: number | null;
  timing_note: string;
  video_meta: { name: string; size: number; lastModified: number };
  notes: ReviewNoteJson[];
};

function timingNote(timing: VideoTiming | null): string {
  if (!timing || !timing.reliable) {
    return "没能从容器读出可靠帧表。fps 和 frame 留空，时间是播放器里的媒体时间，不是用假定帧率换算的帧号。";
  }
  if (timing.mode === "vfr" || !timing.fps) {
    return "可变帧率。frame 是呈现顺序（从 0 起）。timecode 和 t_seconds 来自每一帧的容器时间戳，没有乘一个固定帧率。";
  }
  if (timing.nominalFps && Math.abs(timing.fps.num / timing.fps.den - timing.nominalFps) > 1e-6) {
    return `恒定帧率 ${timing.fps.num}/${timing.fps.den}。时间码按 ${timing.nominalFps} 帧计数（非丢帧），t_seconds 是容器时间戳。frame 从 0 起。`;
  }
  return `恒定帧率。时间码由帧序号和 ${timing.nominalFps ?? "整数"} fps 推出。frame 从 0 起，按呈现顺序。t_seconds 是容器时间戳。`;
}

function stillName(note: Note, used: Map<string, number>): string {
  const base = note.frame == null ? `t_${note.tSeconds.toFixed(3).replace(".", "_")}` : `frame_${String(note.frame).padStart(6, "0")}`;
  const seen = used.get(base) ?? 0;
  used.set(base, seen + 1);
  return seen === 0 ? `frames/${base}.jpg` : `frames/${base}_${seen + 1}.jpg`;
}

function rangeLine(note: Note, timing: VideoTiming | null): string | null {
  if (note.inFrame == null && note.outFrame == null) return null;
  const side = (frame: number | null, label: string) => {
    if (frame == null || !timing?.reliable) return null;
    return `${label} ${formatTimecode(frame, timing)} (frame ${frame})`;
  };
  const parts = [side(note.inFrame, "入点"), side(note.outFrame, "出点")].filter(Boolean);
  return parts.length ? parts.join(" → ") : null;
}

export function buildPacket(input: {
  videoName: string;
  videoSize: number;
  videoLastModified: number;
  timing: VideoTiming | null;
  duration: number;
  notes: Note[];
  stills: Map<string, Uint8Array> | null;
}): { markdown: string; document: ReviewDocument; files: Record<string, Uint8Array> } {
  const timing = input.timing;
  const ordered = sortNotes(input.notes);
  const used = new Map<string, number>();
  const notes: ReviewNoteJson[] = ordered.map((note) => {
    const row: ReviewNoteJson = {
      id: note.id,
      frame: note.frame,
      timecode: note.timecode,
      t_seconds: round6(note.tSeconds),
      in_frame: note.inFrame,
      out_frame: note.outFrame,
      title: note.title,
      comment: note.comment,
      tags: note.tags,
      category: note.category,
    };
    if (note.drawing.length) row.drawing = note.drawing;
    if (input.stills?.has(note.id)) row.screenshot = stillName(note, used);
    return row;
  });

  const fps = timing?.reliable && timing.fps ? timing.fps.num / timing.fps.den : null;
  const document: ReviewDocument = {
    video: input.videoName,
    fps,
    fps_rational: timing?.reliable && timing.fps ? timing.fps : null,
    timecode_fps: timing?.reliable ? timing.nominalFps : null,
    timing: timing?.mode ?? "unknown",
    duration: round6(input.duration),
    frame_count: timing?.reliable ? timing.count : 0,
    codec: timing?.codec ?? null,
    width: timing?.width ?? null,
    height: timing?.height ?? null,
    timing_note: timingNote(timing),
    video_meta: {
      name: input.videoName,
      size: input.videoSize,
      lastModified: input.videoLastModified,
    },
    notes,
  };

  const header = [
    "# 审片记录",
    "",
    `- 视频：${input.videoName}`,
    `- 帧率：${timing?.reliable ? fpsLabel(timing) : "未能可靠读取"}`,
    `- 时长：${round6(input.duration)} 秒`,
    `- 帧数：${timing?.reliable ? `${timing.count}（从 0 计）` : "不可靠"}`,
    `- 说明：${document.timing_note}`,
    "",
  ];
  const blocks = notes.map((note) => {
    const source = ordered.find((item) => item.id === note.id)!;
    const lines = [`## ${note.frame == null ? `${note.timecode}  （帧号不可靠）` : `${note.timecode}  (frame ${note.frame})`}`, ""];
    if (note.title.trim()) lines.push(`**${note.title.trim()}**`, "");
    const meta: string[] = [];
    if (note.category) meta.push(`分类：${note.category}`);
    if (note.tags.length) meta.push(`标签：${note.tags.join("、")}`);
    const range = rangeLine(source, timing);
    if (range) meta.push(`范围：${range}`);
    if (note.screenshot) meta.push(`静帧：${note.screenshot}`);
    if (meta.length) lines.push(meta.join("\n"), "");
    if (note.comment.trim()) lines.push(note.comment.trim(), "");
    return lines.join("\n").trimEnd();
  });
  const markdown = [...header, blocks.join("\n\n---\n\n"), ""].join("\n");

  const files: Record<string, Uint8Array> = {
    "review.md": strToU8(markdown),
    "review.json": strToU8(`${JSON.stringify(document, null, 2)}\n`),
  };
  if (input.stills) {
    for (const note of notes) {
      if (!note.screenshot) continue;
      const bytes = input.stills.get(note.id);
      if (bytes) files[note.screenshot] = bytes;
    }
  }
  return { markdown, document, files };
}

export function zipPacket(files: Record<string, Uint8Array>): Uint8Array {
  return zipSync(files, { level: 1 });
}

function blobPart(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

export function downloadBytes(bytes: Uint8Array, filename: string, type: string) {
  const blob = new Blob([blobPart(bytes)], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function writePacketFolder(dir: FileSystemDirectoryHandle, files: Record<string, Uint8Array>) {
  for (const [path, data] of Object.entries(files)) {
    const parts = path.split("/");
    let folder = dir;
    for (const part of parts.slice(0, -1)) {
      folder = await folder.getDirectoryHandle(part, { create: true });
    }
    const handle = await folder.getFileHandle(parts[parts.length - 1], { create: true });
    const writable = await handle.createWritable();
    await writable.write(new Blob([blobPart(data)]));
    await writable.close();
  }
}

export function packetBaseName(videoName: string): string {
  const stem = videoName.replace(/\.[^.]+$/, "").replace(/[\\/:*?"<>|]+/g, "_").trim();
  return stem || "审片";
}
