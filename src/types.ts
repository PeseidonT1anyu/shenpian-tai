export type Point = { x: number; y: number };

export type Stroke =
  | { tool: "pen"; color: string; width: number; points: Point[] }
  | { tool: "arrow"; color: string; width: number; x1: number; y1: number; x2: number; y2: number }
  | { tool: "rect"; color: string; width: number; x: number; y: number; w: number; h: number };

export type Note = {
  id: string;
  frame: number | null;
  timecode: string;
  tSeconds: number;
  inFrame: number | null;
  outFrame: number | null;
  title: string;
  comment: string;
  tags: string[];
  category: string;
  drawing: Stroke[];
  createdAt: string;
  updatedAt: string;
};

export const CATEGORIES = ["画面", "剪辑", "表演", "声音", "字幕", "节奏", "其他"] as const;

export const DRAW_COLORS = ["#ff3b30", "#f5a524", "#3ecf8e", "#4ea1ff", "#ffffff"] as const;

export const DRAW_WIDTHS = [
  { id: "s", label: "细", value: 0.0028 },
  { id: "m", label: "中", value: 0.0055 },
  { id: "l", label: "粗", value: 0.011 },
] as const;

export type Tool = "pen" | "arrow" | "rect";
