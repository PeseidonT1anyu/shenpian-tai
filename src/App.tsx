import { useRef, useState } from "react";
import { NotesPanel } from "./components/NotesPanel";
import { Stage } from "./components/Stage";
import { Timeline } from "./components/Timeline";
import { useDesk } from "./hooks/useDesk";
import { formatTimecode, fpsLabel } from "./lib/timing";

const SHORTCUTS: [string, string][] = [
  ["空格", "播放 / 暂停"],
  ["←  →", "上一帧 / 下一帧"],
  ["Shift + ← →", "跳 10 帧"],
  ["J  K  L", "上一帧、暂停、播放（再按 L 到 2×、4×）"],
  ["I  O", "设入点 / 出点"],
  ["X", "清除入出点"],
  ["[  ]", "上一条 / 下一条意见"],
  ["Ctrl + Enter", "在当前帧新建意见"],
  ["Ctrl + Z", "撤销一笔"],
  ["?", "打开这张表"],
];

export function App() {
  const desk = useDesk();
  const videoInput = useRef<HTMLInputElement>(null);
  const projectInput = useRef<HTMLInputElement>(null);
  const [jump, setJump] = useState("");
  const reliable = !!desk.timing?.reliable;
  const frameLabel = desk.frame == null ? "" : String(desk.frame);
  return (
    <div className="app" onDragEnter={desk.onDragEnter} onDragOver={desk.onDragOver} onDragLeave={desk.onDragLeave} onDrop={desk.onDrop}>
      <header className="topbar">
        <div className="brand">
          <span className="mark" aria-hidden="true" />
          <div>
            <strong>审片台</strong>
            <em>个人逐帧看片</em>
          </div>
        </div>
        <div className="file-meta">
          <span className="filename" title={desk.file?.name ?? ""}>
            {desk.file ? desk.file.name : "还没有片子"}
          </span>
          {desk.file && desk.timing && (
            <span className="file-sub">
              {desk.timing.codec ?? "未知编码"}
              {desk.timing.width && desk.timing.height ? ` · ${desk.timing.width}×${desk.timing.height}` : ""}
              {" · "}
              {fpsLabel(desk.timing)}
            </span>
          )}
        </div>
        <div className="top-actions">
          <button type="button" className="btn" onClick={() => videoInput.current?.click()}>
            打开视频
          </button>
          <button type="button" className="btn" onClick={desk.saveProject} disabled={!desk.file}>
            保存工程
          </button>
          <button type="button" className="btn" onClick={() => projectInput.current?.click()}>
            打开工程
          </button>
          <label className="check">
            <input data-testid="include-stills" type="checkbox" checked={desk.includeStills} onChange={(event) => desk.setIncludeStills(event.target.checked)} />
            静帧
          </label>
          <button type="button" className="btn primary" data-testid="export-zip" onClick={() => void desk.exportZip()} disabled={!desk.file || !!desk.busy}>
            {desk.busy ?? "下载 ZIP"}
          </button>
          <button type="button" className="btn" onClick={() => void desk.exportFolder()} disabled={!desk.file || !!desk.busy}>
            写入文件夹
          </button>
          <button type="button" className="btn ghost" onClick={() => desk.setHelpOpen(true)}>
            快捷键
          </button>
        </div>
        <input
          ref={videoInput}
          data-testid="video-input"
          className="sr-only"
          type="file"
          accept="video/mp4,video/webm,video/quicktime,.mp4,.m4v,.mov,.webm,.mkv"
          onChange={(event) => {
            const next = event.target.files?.[0];
            event.target.value = "";
            if (next) desk.openFile(next);
          }}
        />
        <input
          ref={projectInput}
          className="sr-only"
          type="file"
          accept="application/json,.json"
          onChange={(event) => {
            const next = event.target.files?.[0];
            event.target.value = "";
            if (next) desk.loadProjectFile(next);
          }}
        />
      </header>

      {!desk.file ? (
        <main className="empty">
          <div className="empty-card">
            <p className="eyebrow">本地审片，不上传</p>
            <h1>把成片拖到这里</h1>
            <p>视频只留在这台电脑上播放。意见、标注和工程 JSON 存在浏览器里，刷新后重新打开同一个文件就能接上。</p>
            <button type="button" className="btn primary large" onClick={() => videoInput.current?.click()}>
              选择视频
            </button>
            <ul>
              <li>Chrome 里比较稳的是 H.264 的 MP4，以及 VP8 / VP9 的 WebM。</li>
              <li>HEVC、ProRes、部分手机 MOV 往往解不出来。</li>
              <li>帧号从容器的样本时间表读取。读不到时会直接说明，不会用「时间 × 假定帧率」冒充帧号。</li>
            </ul>
          </div>
        </main>
      ) : (
        <main className="workspace">
          <section className="monitor">
            <Stage
              videoRef={desk.videoRef}
              url={desk.url}
              tool={desk.tool}
              color={desk.color}
              strokeWidth={desk.strokeWidth}
              strokes={desk.overlayStrokes}
              disabled={!desk.hydrated || !!desk.busy}
              timecode={desk.timecode}
              frameLabel={frameLabel}
              settled={desk.settled || !reliable}
              reliable={reliable}
              onTool={desk.setTool}
              onColor={desk.setColor}
              onWidth={desk.setStrokeWidth}
              onStroke={desk.addStroke}
              onUndo={desk.undoStroke}
              onClear={desk.clearDrawing}
              onLoadedMetadata={desk.onLoadedMetadata}
              onVideoError={desk.onVideoError}
              onPlay={() => desk.setPlaying(true)}
              onPause={() => desk.setPlaying(false)}
            />
            {desk.videoError && (
              <p className="banner" data-testid="timing-banner">
                {desk.videoError}
              </p>
            )}
            {!desk.videoError && desk.timing && !desk.timing.reliable && (
              <p className="banner" data-testid="timing-banner">
                {desk.timing.reason}
              </p>
            )}
            {desk.projectWarning && <p className="banner warn">{desk.projectWarning}</p>}
            {desk.seekNote && (
              <p className="banner warn" data-testid="seek-note">
                {desk.seekNote}
              </p>
            )}
            <p className="status-line" data-testid="timing-status">
              {desk.timingLine}
              {desk.timing?.reliable && desk.timing.notices.length > 1 ? ` ${desk.timing.notices.slice(1).join(" ")}` : ""}
            </p>
            <div className="transport">
              <div className="transport-buttons">
                <button type="button" data-testid="prev-frame" className="btn" onClick={() => desk.step(-1)} disabled={!!desk.busy}>
                  {reliable ? "上一帧" : "−0.1 秒"}
                </button>
                <button type="button" data-testid="play" className="btn play" onClick={desk.togglePlay} disabled={!!desk.busy}>
                  {desk.playing ? "暂停" : "播放"}
                  {desk.rate > 1 ? ` ${desk.rate}×` : ""}
                </button>
                <button type="button" data-testid="next-frame" className="btn" onClick={() => desk.step(1)} disabled={!!desk.busy}>
                  {reliable ? "下一帧" : "+0.1 秒"}
                </button>
              </div>
              <div className="readout">
                <strong>{desk.timecode}</strong>
                <span>{reliable && desk.frame != null && desk.timing ? `帧 ${desk.frame} · 共 ${desk.timing.count}` : desk.file ? "帧号不可用" : ""}</span>
              </div>
              <form
                className="jump"
                onSubmit={(event) => {
                  event.preventDefault();
                  const index = Number(jump);
                  if (Number.isInteger(index)) desk.jumpTo(index);
                }}
              >
                <input
                  data-testid="jump-frame"
                  inputMode="numeric"
                  value={jump}
                  placeholder="帧号"
                  disabled={!reliable}
                  onChange={(event) => setJump(event.target.value)}
                />
                <button type="submit" data-testid="jump-go" className="btn" disabled={!reliable}>
                  跳转
                </button>
              </form>
              <div className="marks">
                <button type="button" className="btn" onClick={desk.setIn} disabled={!reliable || desk.frame == null}>
                  入点{desk.inFrame != null && desk.timing ? ` ${formatTimecode(desk.inFrame, desk.timing)}` : ""}
                </button>
                <button type="button" className="btn" onClick={desk.setOut} disabled={!reliable || desk.frame == null}>
                  出点{desk.outFrame != null && desk.timing ? ` ${formatTimecode(desk.outFrame, desk.timing)}` : ""}
                </button>
                <button type="button" className="btn ghost" onClick={desk.clearMarks} disabled={desk.inFrame == null && desk.outFrame == null}>
                  清除
                </button>
              </div>
            </div>
            <Timeline
              duration={desk.duration}
              playhead={reliable && desk.frame != null && desk.timing ? (desk.timing.pts[desk.frame] ?? 0) : desk.mediaTime}
              timing={desk.timing}
              notes={desk.notes}
              selectedId={desk.selectedId}
              inFrame={desk.inFrame}
              outFrame={desk.outFrame}
              onSeekFrame={desk.jumpTo}
              onSeekTime={desk.seekTime}
              onSelect={desk.selectNote}
            />
          </section>
          <NotesPanel
            notes={desk.notes}
            selected={desk.selected}
            timing={desk.timing}
            frame={desk.frame}
            reliable={reliable}
            inFrame={desk.inFrame}
            outFrame={desk.outFrame}
            autosave={desk.autosave}
            titleFocus={desk.titleFocus}
            disabled={!desk.hydrated || !!desk.busy}
            onCreate={desk.createNote}
            onSelect={desk.selectNote}
            onPatch={desk.patchNote}
            onDelete={desk.deleteNote}
            onApplyMarks={desk.applyMarks}
            onClearRange={desk.clearNoteRange}
            onJump={desk.jumpTo}
          />
        </main>
      )}

      {desk.toast && (
        <div className="toast" data-testid="toast" role="status">
          <span>{desk.toast}</span>
          <button type="button" onClick={() => desk.setToast(null)}>
            关闭
          </button>
        </div>
      )}
      {desk.dragging && <div className="dropveil">松开，打开这个文件</div>}
      {desk.helpOpen && (
        <div className="modal-back" onClick={() => desk.setHelpOpen(false)}>
          <div className="modal" role="dialog" aria-labelledby="help-title" onClick={(event) => event.stopPropagation()}>
            <h2 id="help-title">快捷键</h2>
            <p>在输入框里打字时，这些键不会抢走光标。Ctrl + Enter 随时可以再记一条。</p>
            <dl>
              {SHORTCUTS.map(([key, action]) => (
                <div key={key}>
                  <dt>{key}</dt>
                  <dd>{action}</dd>
                </div>
              ))}
            </dl>
            <button type="button" className="btn primary" onClick={() => desk.setHelpOpen(false)}>
              知道了
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
