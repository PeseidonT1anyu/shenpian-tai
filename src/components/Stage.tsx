import { useCallback, useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import { paintStrokes } from "../lib/drawing";
import type { Stroke, Tool } from "../types";
import { DRAW_COLORS, DRAW_WIDTHS } from "../types";

type Point = { x: number; y: number };

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function Stage({
  videoRef,
  url,
  tool,
  color,
  strokeWidth,
  strokes,
  disabled,
  timecode,
  frameLabel,
  settled,
  reliable,
  onTool,
  onColor,
  onWidth,
  onStroke,
  onUndo,
  onClear,
  onLoadedMetadata,
  onVideoError,
  onPlay,
  onPause,
}: {
  videoRef: RefObject<HTMLVideoElement | null>;
  url: string | null;
  tool: Tool;
  color: string;
  strokeWidth: number;
  strokes: Stroke[];
  disabled: boolean;
  timecode: string;
  frameLabel: string;
  settled: boolean;
  reliable: boolean;
  onTool: (tool: Tool) => void;
  onColor: (color: string) => void;
  onWidth: (width: number) => void;
  onStroke: (stroke: Stroke) => void;
  onUndo: () => void;
  onClear: () => void;
  onLoadedMetadata: () => void;
  onVideoError: () => void;
  onPlay: () => void;
  onPause: () => void;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [box, setBox] = useState({ left: 0, top: 0, width: 0, height: 0 });
  const [draft, setDraft] = useState<Stroke | null>(null);
  const drawing = useRef(false);

  const measure = useCallback(() => {
    const frame = frameRef.current;
    const video = videoRef.current;
    if (!frame || !video || !video.videoWidth || !video.videoHeight) return;
    const rect = frame.getBoundingClientRect();
    const scale = Math.min(rect.width / video.videoWidth, rect.height / video.videoHeight);
    const width = video.videoWidth * scale;
    const height = video.videoHeight * scale;
    setBox({
      left: (rect.width - width) / 2,
      top: (rect.height - height) / 2,
      width,
      height,
    });
  }, [videoRef]);

  useEffect(() => {
    measure();
    const frame = frameRef.current;
    if (!frame) return;
    const observer = new ResizeObserver(() => measure());
    observer.observe(frame);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [measure, url]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || box.width < 2 || box.height < 2) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(box.width * dpr));
    canvas.height = Math.max(1, Math.round(box.height * dpr));
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, box.width, box.height);
    paintStrokes(ctx, draft ? [...strokes, draft] : strokes, box.width, box.height);
  }, [box, strokes, draft]);

  function pointOf(event: PointerEvent<HTMLCanvasElement>): Point {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: clamp01((event.clientX - rect.left) / Math.max(1, rect.width)),
      y: clamp01((event.clientY - rect.top) / Math.max(1, rect.height)),
    };
  }

  function commit(stroke: Stroke | null) {
    if (!stroke) return;
    if (stroke.tool === "pen" && stroke.points.length === 0) return;
    if (stroke.tool === "rect") {
      const x = stroke.w < 0 ? stroke.x + stroke.w : stroke.x;
      const y = stroke.h < 0 ? stroke.y + stroke.h : stroke.y;
      const w = Math.abs(stroke.w);
      const h = Math.abs(stroke.h);
      if (w < 0.004 && h < 0.004) return;
      onStroke({ ...stroke, x, y, w, h });
      return;
    }
    if (stroke.tool === "arrow") {
      const dx = stroke.x2 - stroke.x1;
      const dy = stroke.y2 - stroke.y1;
      if (dx * dx + dy * dy < 0.00005) return;
    }
    onStroke(stroke);
  }

  return (
    <div className="stage-row">
      <div className="tools" role="toolbar" aria-label="画面标注">
        <button type="button" data-testid="tool-pen" className={tool === "pen" ? "tool on" : "tool"} onClick={() => onTool("pen")}>
          画笔
        </button>
        <button type="button" data-testid="tool-arrow" className={tool === "arrow" ? "tool on" : "tool"} onClick={() => onTool("arrow")}>
          箭头
        </button>
        <button type="button" data-testid="tool-rect" className={tool === "rect" ? "tool on" : "tool"} onClick={() => onTool("rect")}>
          方框
        </button>
        <div className="swatches">
          {DRAW_COLORS.map((swatch) => (
            <button
              key={swatch}
              type="button"
              className={swatch === color ? "swatch on" : "swatch"}
              style={{ background: swatch }}
              aria-label={swatch}
              onClick={() => onColor(swatch)}
            />
          ))}
        </div>
        <div className="widths">
          {DRAW_WIDTHS.map((item) => (
            <button key={item.id} type="button" className={item.value === strokeWidth ? "tool on" : "tool"} onClick={() => onWidth(item.value)}>
              {item.label}
            </button>
          ))}
        </div>
        <button type="button" className="tool" onClick={onUndo} disabled={disabled}>
          撤销
        </button>
        <button type="button" className="tool" onClick={onClear} disabled={disabled}>
          清除
        </button>
      </div>
      <div className="frame" ref={frameRef}>
        <video
          ref={videoRef}
          src={url ?? undefined}
          preload="auto"
          playsInline
          onLoadedMetadata={() => {
            onLoadedMetadata();
            measure();
          }}
          onError={onVideoError}
          onPlay={onPlay}
          onPause={onPause}
        />
        <div className="picture-layer" style={{ left: box.left, top: box.top, width: box.width, height: box.height }}>
          <canvas
            ref={canvasRef}
            data-testid="overlay"
            className={disabled ? "overlay locked" : "overlay"}
            onPointerDown={(event) => {
              if (disabled || box.width < 2) return;
              onPause();
              const point = pointOf(event);
              drawing.current = true;
              event.currentTarget.setPointerCapture(event.pointerId);
              if (tool === "pen") setDraft({ tool, color, width: strokeWidth, points: [point] });
              else if (tool === "arrow") setDraft({ tool, color, width: strokeWidth, x1: point.x, y1: point.y, x2: point.x, y2: point.y });
              else setDraft({ tool, color, width: strokeWidth, x: point.x, y: point.y, w: 0, h: 0 });
            }}
            onPointerMove={(event) => {
              if (!drawing.current) return;
              const point = pointOf(event);
              setDraft((current) => {
                if (!current) return current;
                if (current.tool === "pen") {
                  const last = current.points[current.points.length - 1];
                  const dx = point.x - last.x;
                  const dy = point.y - last.y;
                  if (dx * dx + dy * dy < 0.000004) return current;
                  return { ...current, points: current.points.length > 4000 ? current.points : [...current.points, point] };
                }
                if (current.tool === "arrow") return { ...current, x2: point.x, y2: point.y };
                return { ...current, w: point.x - current.x, h: point.y - current.y };
              });
            }}
            onPointerUp={() => {
              if (!drawing.current) return;
              drawing.current = false;
              setDraft((current) => {
                commit(current);
                return null;
              });
            }}
          />
          <div className="burnin">
            <div data-testid="timecode">{timecode}</div>
            <div
              data-testid="frame-index"
              data-settled={settled ? "true" : "false"}
              data-frame={reliable ? frameLabel : ""}
              data-reliable={reliable ? "true" : "false"}
            >
              {reliable ? `帧 ${frameLabel}` : "帧号不可靠"}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
