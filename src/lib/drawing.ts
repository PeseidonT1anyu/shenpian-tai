import type { Stroke } from "../types";

export function paintStrokes(ctx: CanvasRenderingContext2D, strokes: Stroke[], width: number, height: number) {
  const scale = Math.min(width, height);
  for (const stroke of strokes) {
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = stroke.color;
    ctx.fillStyle = stroke.color;
    const line = Math.max(1, stroke.width * scale);
    ctx.lineWidth = line;
    if (stroke.tool === "pen") paintPen(ctx, stroke, width, height, line);
    else if (stroke.tool === "rect") ctx.strokeRect(stroke.x * width, stroke.y * height, stroke.w * width, stroke.h * height);
    else paintArrow(ctx, stroke.x1 * width, stroke.y1 * height, stroke.x2 * width, stroke.y2 * height, line);
    ctx.restore();
  }
}

function paintPen(
  ctx: CanvasRenderingContext2D,
  stroke: Extract<Stroke, { tool: "pen" }>,
  width: number,
  height: number,
  line: number,
) {
  const points = stroke.points;
  if (points.length === 0) return;
  if (points.length === 1) {
    ctx.beginPath();
    ctx.arc(points[0].x * width, points[0].y * height, line / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  ctx.beginPath();
  ctx.moveTo(points[0].x * width, points[0].y * height);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x * width, points[i].y * height);
  ctx.stroke();
}

function paintArrow(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, line: number) {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const head = Math.max(10, line * 4.5);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - head * Math.cos(angle - Math.PI / 6), y2 - head * Math.sin(angle - Math.PI / 6));
  ctx.lineTo(x2 - head * Math.cos(angle + Math.PI / 6), y2 - head * Math.sin(angle + Math.PI / 6));
  ctx.closePath();
  ctx.fill();
}

export async function captureJpeg(video: HTMLVideoElement, strokes: Stroke[], quality = 0.92): Promise<Uint8Array> {
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height) throw new Error("画面还没有尺寸，暂时截不了静帧。");
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建画布。");
  ctx.drawImage(video, 0, 0, width, height);
  paintStrokes(ctx, strokes, width, height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
  if (!blob) throw new Error("浏览器没有导出 JPEG。");
  return new Uint8Array(await blob.arrayBuffer());
}
