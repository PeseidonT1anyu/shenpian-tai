import { useEffect, useRef, useState } from "react";
import { renderMarkdown } from "../lib/markdown";
import { sortNotes } from "../lib/notes";
import { formatTimecode, type VideoTiming } from "../lib/timing";
import type { Note } from "../types";
import { CATEGORIES } from "../types";

export function NotesPanel({
  notes,
  selected,
  timing,
  frame,
  reliable,
  inFrame,
  outFrame,
  autosave,
  titleFocus,
  disabled,
  onCreate,
  onSelect,
  onPatch,
  onDelete,
  onApplyMarks,
  onClearRange,
  onJump,
}: {
  notes: Note[];
  selected: Note | null;
  timing: VideoTiming | null;
  frame: number | null;
  reliable: boolean;
  inFrame: number | null;
  outFrame: number | null;
  autosave: string;
  titleFocus: number;
  disabled: boolean;
  onCreate: () => void;
  onSelect: (id: string) => void;
  onPatch: (id: string, patch: Partial<Note>) => void;
  onDelete: (id: string) => void;
  onApplyMarks: () => void;
  onClearRange: () => void;
  onJump: (index: number) => void;
}) {
  const titleRef = useRef<HTMLInputElement>(null);
  const [tagDraft, setTagDraft] = useState("");
  const [preview, setPreview] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);

  useEffect(() => {
    if (titleFocus > 0) titleRef.current?.focus();
  }, [titleFocus]);

  useEffect(() => {
    setTagDraft("");
    setPendingDelete(null);
  }, [selected?.id]);

  function addTag() {
    if (!selected) return;
    const tag = tagDraft.trim().replace(/,$/, "");
    if (!tag || selected.tags.includes(tag)) {
      setTagDraft("");
      return;
    }
    onPatch(selected.id, { tags: [...selected.tags, tag] });
    setTagDraft("");
  }

  const ordered = sortNotes(notes);
  const markText = (index: number | null) => (index != null && timing?.reliable ? `${formatTimecode(index, timing)} · 帧 ${index}` : "未设");

  return (
    <aside className="notepad">
      <div className="notepad-head">
        <div>
          <h2>修改意见</h2>
          <p data-testid="autosave">{autosave}</p>
        </div>
        <button type="button" className="btn primary" data-testid="add-note" onClick={onCreate} disabled={disabled}>
          在此帧新建
        </button>
      </div>
      <div className="note-scroll">
        {ordered.length === 0 && <p className="empty-copy">还没有意见。停在某一帧，写下来，或者直接在画面上画。</p>}
        <ul className="note-list">
          {ordered.map((note) => (
            <li key={note.id}>
              <button
                type="button"
                className={note.id === selected?.id ? "note-item on" : "note-item"}
                data-testid="note-item"
                data-note-id={note.id}
                onClick={() => onSelect(note.id)}
              >
                <span className="note-tc">{note.timecode}</span>
                <span className="note-title">{note.title || "未命名"}</span>
                <span className="note-meta">
                  {note.category}
                  {note.drawing.length ? " · 有标注" : ""}
                  {note.frame != null ? ` · 帧 ${note.frame}` : ""}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      {selected && (
        <div className="editor">
          <div className="editor-kicker">
            <span>
              {selected.frame != null ? `${selected.timecode} · 帧 ${selected.frame}` : selected.timecode}
            </span>
            {selected.frame != null && selected.frame !== frame && (
              <button type="button" className="text-btn" onClick={() => onJump(selected.frame!)}>
                回到该帧
              </button>
            )}
          </div>
          <input
            ref={titleRef}
            data-testid="note-title"
            value={selected.title}
            placeholder="标题，比如：脸部过曝"
            onChange={(event) => onPatch(selected.id, { title: event.target.value })}
          />
          <div className="chips" role="group" aria-label="分类">
            {CATEGORIES.map((category) => (
              <button
                key={category}
                type="button"
                data-testid={`category-${category}`}
                className={selected.category === category ? "chip on" : "chip"}
                onClick={() => onPatch(selected.id, { category })}
              >
                {category}
              </button>
            ))}
          </div>
          <div className="editor-bar">
            <span>{preview ? "预览" : "Markdown"}</span>
            <button type="button" className="text-btn" onClick={() => setPreview((value) => !value)}>
              {preview ? "返回编辑" : "预览"}
            </button>
          </div>
          {preview ? (
            <div className="preview" dangerouslySetInnerHTML={{ __html: renderMarkdown(selected.comment || "（没有正文）") }} />
          ) : (
            <textarea
              data-testid="note-body"
              value={selected.comment}
              placeholder={"正文。支持 **加粗**、- 列表。\nCtrl + Enter 再记一条。"}
              onChange={(event) => onPatch(selected.id, { comment: event.target.value })}
            />
          )}
          <div className="tags">
            {selected.tags.map((tag) => (
              <button key={tag} type="button" className="tag" onClick={() => onPatch(selected.id, { tags: selected.tags.filter((item) => item !== tag) })}>
                {tag} ×
              </button>
            ))}
            <input
              data-testid="note-tag"
              value={tagDraft}
              placeholder="标签，回车添加"
              onChange={(event) => setTagDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === ",") {
                  event.preventDefault();
                  addTag();
                } else if (event.key === "Backspace" && !tagDraft && selected.tags.length) {
                  onPatch(selected.id, { tags: selected.tags.slice(0, -1) });
                }
              }}
            />
          </div>
          <div className="range-box">
            <p>
              入点 {markText(inFrame)}
              <br />
              出点 {markText(outFrame)}
            </p>
            <div className="row-actions">
              <button type="button" className="btn" data-testid="apply-range" onClick={onApplyMarks} disabled={!reliable}>
                写入这条
              </button>
              <button type="button" className="btn" onClick={onClearRange}>
                清除范围
              </button>
            </div>
            {(selected.inFrame != null || selected.outFrame != null) && (
              <p className="fine">
                这条范围：{selected.inFrame ?? "—"} → {selected.outFrame ?? "—"}
              </p>
            )}
          </div>
          <div className="editor-foot">
            <button
              type="button"
              className={pendingDelete === selected.id ? "btn danger" : "btn"}
              onClick={() => {
                if (pendingDelete === selected.id) onDelete(selected.id);
                else setPendingDelete(selected.id);
              }}
            >
              {pendingDelete === selected.id ? "确认删除" : "删除"}
            </button>
            <span className="fine">画笔、箭头、方框会记在这一帧上。</span>
          </div>
        </div>
      )}
    </aside>
  );
}
