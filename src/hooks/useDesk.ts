import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { captureJpeg } from "../lib/drawing";
import { buildPacket, downloadBytes, packetBaseName, writePacketFolder, zipPacket } from "../lib/exportPacket";
import { loadTiming } from "../lib/mp4";
import { blankNote, isEmptyNote, noteTiming, orderedMarks, sortNotes } from "../lib/notes";
import { landOnFrame, seekMedia } from "../lib/player";
import { loadSaved, projectFromUnknown, saveDesk, type SavedDesk, type VideoIdentity } from "../lib/storage";
import { formatClock, formatTimecode, frameIndexAtTime, type VideoTiming } from "../lib/timing";
import type { Note, Stroke, Tool } from "../types";

function identityOf(file: File): VideoIdentity {
  return { name: file.name, size: file.size, lastModified: file.lastModified };
}

function clockLabel(date: Date): string {
  return date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function useDesk() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const timingRef = useRef<VideoTiming | null>(null);
  const notesRef = useRef<Note[]>([]);
  const selectedIdRef = useRef<string | null>(null);
  const frameRef = useRef<number | null>(null);
  const desiredRef = useRef(0);
  const mediaTimeRef = useRef(0);
  const seekingRef = useRef(false);
  const runRef = useRef(false);
  const mountedRef = useRef(true);
  const startedFor = useRef("");
  const fileRef = useRef<File | null>(null);
  const inRef = useRef<number | null>(null);
  const outRef = useRef<number | null>(null);
  const hydratedRef = useRef(false);
  const busyRef = useRef(false);
  const generation = useRef(0);
  const saveChain = useRef(Promise.resolve());
  const dragDepth = useRef(0);

  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [timing, setTiming] = useState<VideoTiming | null>(null);
  const [frame, setFrame] = useState<number | null>(null);
  const [mediaTime, setMediaTime] = useState(0);
  const [settled, setSettled] = useState(false);
  const [seekNote, setSeekNote] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);
  const [clockDuration, setClockDuration] = useState(0);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [metaTick, setMetaTick] = useState(0);
  const [inFrame, setInFrame] = useState<number | null>(null);
  const [outFrame, setOutFrame] = useState<number | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>("pen");
  const [color, setColor] = useState("#ff3b30");
  const [strokeWidth, setStrokeWidth] = useState(0.0055);
  const [hydrated, setHydrated] = useState(false);
  const [autosave, setAutosave] = useState("打开视频后，意见会留在这台浏览器里");
  const [projectWarning, setProjectWarning] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [includeStills, setIncludeStills] = useState(true);
  const [titleFocus, setTitleFocus] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [loadingTiming, setLoadingTiming] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    timingRef.current = timing;
  }, [timing]);
  useEffect(() => {
    notesRef.current = notes;
  }, [notes]);
  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);
  useEffect(() => {
    inRef.current = inFrame;
    outRef.current = outFrame;
  }, [inFrame, outFrame]);
  useEffect(() => {
    hydratedRef.current = hydrated;
  }, [hydrated]);
  useEffect(() => {
    busyRef.current = busy != null;
  }, [busy]);

  const publishTime = useCallback((seconds: number) => {
    mediaTimeRef.current = seconds;
    setMediaTime(seconds);
  }, []);

  const publishFrame = useCallback((index: number | null) => {
    frameRef.current = index;
    setFrame(index);
  }, []);

  const commitNotes = useCallback((next: Note[]) => {
    notesRef.current = next;
    setNotes(next);
  }, []);

  const duration = useMemo(() => {
    const table = timing?.reliable ? timing.duration : 0;
    return Math.max(table, Number.isFinite(clockDuration) ? clockDuration : 0);
  }, [timing, clockDuration]);

  const timecode = useMemo(() => {
    if (timing?.reliable && frame != null) return formatTimecode(frame, timing);
    if (file) return formatClock(mediaTime);
    return "00:00:00:00";
  }, [timing, frame, mediaTime, file]);

  const selected = notes.find((note) => note.id === selectedId) ?? null;

  const remember = useCallback(
    (snapshot?: { notes?: Note[]; selectedId?: string | null; inFrame?: number | null; outFrame?: number | null }) => {
      const current = fileRef.current;
      if (!current || !hydratedRef.current) return;
      const desk: SavedDesk = {
        version: 1,
        app: "shenpian-tai",
        video: identityOf(current),
        notes: snapshot?.notes ?? notesRef.current,
        selectedId: snapshot && "selectedId" in snapshot ? snapshot.selectedId ?? null : selectedIdRef.current,
        inFrame: snapshot && "inFrame" in snapshot ? snapshot.inFrame ?? null : inRef.current,
        outFrame: snapshot && "outFrame" in snapshot ? snapshot.outFrame ?? null : outRef.current,
        savedAt: Date.now(),
      };
      saveChain.current = saveChain.current
        .catch(() => undefined)
        .then(async () => {
          await saveDesk(desk);
          if (mountedRef.current) setAutosave(`已自动保存 ${clockLabel(new Date())}`);
        })
        .catch(() => {
          if (mountedRef.current) setAutosave("自动保存失败，请用「保存工程」带走一份 JSON");
        });
    },
    [],
  );

  const goToFrame = useCallback(
    async (index: number) => {
      const currentTiming = timingRef.current;
      const video = videoRef.current;
      if (!currentTiming?.reliable || !video || currentTiming.count === 0) return;
      const clamped = Math.min(currentTiming.count - 1, Math.max(0, Math.round(index)));
      desiredRef.current = clamped;
      publishFrame(clamped);
      setSettled(false);
      setSeekNote(null);
      if (runRef.current) return;
      runRef.current = true;
      seekingRef.current = true;
      try {
        while (mountedRef.current) {
          const target = desiredRef.current;
          const liveVideo = videoRef.current;
          const liveTiming = timingRef.current;
          if (!liveVideo || !liveTiming?.reliable) break;
          liveVideo.pause();
          setPlaying(false);
          setRate(1);
          liveVideo.playbackRate = 1;
          const landed = await landOnFrame(liveVideo, liveTiming, target);
          if (!mountedRef.current) return;
          if (desiredRef.current !== target) continue;
          publishFrame(landed.index);
          publishTime(liveTiming.pts[landed.index] ?? liveVideo.currentTime);
          setSettled(true);
          setSeekNote(landed.confirmed ? null : `想停在第 ${target} 帧，浏览器实际停在第 ${landed.index} 帧。`);
          if (desiredRef.current !== target) continue;
          desiredRef.current = landed.index;
          break;
        }
      } finally {
        seekingRef.current = false;
        runRef.current = false;
        if (mountedRef.current && timingRef.current?.reliable && desiredRef.current !== frameRef.current) {
          void goToFrame(desiredRef.current);
        }
      }
    },
    [publishFrame, publishTime],
  );

  const nudgeTo = useCallback(
    async (seconds: number) => {
      const video = videoRef.current;
      if (!video) return;
      video.pause();
      setPlaying(false);
      const durationSeconds = Number.isFinite(video.duration) ? video.duration : seconds;
      const target = Math.min(Math.max(0, seconds), durationSeconds || seconds);
      await seekMedia(video, target);
      if (!mountedRef.current) return;
      publishTime(video.currentTime);
      publishFrame(null);
      setSettled(true);
    },
    [publishFrame, publishTime],
  );

  const openFile = useCallback((next: File) => {
    const gen = ++generation.current;
    const objectUrl = URL.createObjectURL(next);
    fileRef.current = next;
    startedFor.current = "";
    frameRef.current = null;
    desiredRef.current = 0;
    hydratedRef.current = false;
    busyRef.current = false;
    setFile(next);
    setUrl(objectUrl);
    setTiming(null);
    setFrame(null);
    setMediaTime(0);
    setSettled(false);
    setSeekNote(null);
    setPlaying(false);
    setRate(1);
    setClockDuration(0);
    setVideoError(null);
    setInFrame(null);
    setOutFrame(null);
    commitNotes([]);
    setSelectedId(null);
    setHydrated(false);
    setProjectWarning(null);
    setLoadingTiming(true);
    setAutosave("正在读取帧表和上次的意见…");
    void Promise.all([loadTiming(next), loadSaved(identityOf(next)).catch(() => null)])
      .then(([nextTiming, saved]) => {
        if (!mountedRef.current || generation.current !== gen) return;
        setTiming(nextTiming);
        const restored = saved?.notes ?? [];
        commitNotes(restored);
        setSelectedId(saved?.selectedId && restored.some((note) => note.id === saved.selectedId) ? saved.selectedId : null);
        setInFrame(saved?.inFrame ?? null);
        setOutFrame(saved?.outFrame ?? null);
        hydratedRef.current = true;
        setHydrated(true);
        setLoadingTiming(false);
        setAutosave(restored.length ? `已恢复 ${restored.length} 条意见` : "意见会自动留在这台浏览器里");
      })
      .catch(() => {
        if (!mountedRef.current || generation.current !== gen) return;
        hydratedRef.current = true;
        setLoadingTiming(false);
        setHydrated(true);
        setToast("读视频结构失败。可以继续按媒体时间做备注，但帧号不可靠。");
      });
  }, [commitNotes]);

  useEffect(() => {
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [url]);

  useEffect(() => {
    if (!url || !timing?.reliable || !hydrated) return;
    const video = videoRef.current;
    if (!video || video.readyState < 1) return;
    if (startedFor.current === url) return;
    if (frameRef.current != null && frameRef.current !== 0) {
      startedFor.current = url;
      return;
    }
    startedFor.current = url;
    void goToFrame(0);
  }, [url, timing, hydrated, metaTick, goToFrame]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !url) return;
    let stop = false;
    let handle = 0;
    const tick = (_now: number, metadata: VideoFrameCallbackMetadata) => {
      if (stop) return;
      if (!video.paused && !seekingRef.current) {
        const live = timingRef.current;
        if (live?.reliable) {
          const index = frameIndexAtTime(live.pts, metadata.mediaTime);
          if (index !== frameRef.current) {
            publishFrame(index);
            desiredRef.current = index;
            publishTime(metadata.mediaTime);
            setSettled(true);
          }
        } else {
          publishTime(metadata.mediaTime);
        }
      }
      handle = video.requestVideoFrameCallback(tick);
    };
    if (typeof video.requestVideoFrameCallback === "function") handle = video.requestVideoFrameCallback(tick);
    const onTime = () => {
      if (seekingRef.current) return;
      publishTime(video.currentTime);
      const live = timingRef.current;
      if (live?.reliable && !video.paused) {
        const index = frameIndexAtTime(live.pts, video.currentTime);
        publishFrame(index);
        desiredRef.current = index;
      }
    };
    const onDuration = () => {
      if (Number.isFinite(video.duration)) setClockDuration(video.duration);
    };
    video.addEventListener("timeupdate", onTime);
    video.addEventListener("durationchange", onDuration);
    return () => {
      stop = true;
      if (handle) video.cancelVideoFrameCallback?.(handle);
      video.removeEventListener("timeupdate", onTime);
      video.removeEventListener("durationchange", onDuration);
    };
  }, [url, publishFrame, publishTime]);

  useEffect(() => {
    if (!hydrated || !file) return;
    remember();
  }, [notes, selectedId, inFrame, outFrame, hydrated, file, remember]);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video || busyRef.current) return;
    if (video.paused) {
      video.playbackRate = 1;
      setRate(1);
      void video.play().catch(() => setToast("无法播放。这个浏览器多半解不出该编码。"));
    } else {
      video.pause();
      video.playbackRate = 1;
      setRate(1);
      setPlaying(false);
    }
  }, []);

  const pause = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    video.pause();
    video.playbackRate = 1;
    setRate(1);
    setPlaying(false);
  }, []);

  const faster = useCallback(() => {
    const video = videoRef.current;
    if (!video || busyRef.current) return;
    if (video.paused) {
      video.playbackRate = 1;
      setRate(1);
      void video.play().catch(() => setToast("无法播放。这个浏览器多半解不出该编码。"));
      return;
    }
    const next = video.playbackRate < 1.5 ? 2 : video.playbackRate < 3 ? 4 : 1;
    video.playbackRate = next;
    setRate(next);
  }, []);

  const step = useCallback(
    (delta: number) => {
      if (busyRef.current) return;
      const live = timingRef.current;
      if (!live?.reliable) {
        const amount = Math.sign(delta) * (Math.abs(delta) >= 10 ? 1 : 0.1);
        void nudgeTo(mediaTimeRef.current + amount);
        return;
      }
      const base = desiredRef.current;
      void goToFrame(base + delta);
    },
    [goToFrame, nudgeTo],
  );

  const jumpTo = useCallback(
    (index: number) => {
      if (timingRef.current?.reliable) void goToFrame(index);
    },
    [goToFrame],
  );

  const onLoadedMetadata = useCallback(() => {
    const video = videoRef.current;
    if (video && Number.isFinite(video.duration)) setClockDuration(video.duration);
    setVideoError(null);
    setMetaTick((value) => value + 1);
  }, []);

  const onVideoError = useCallback(() => {
    const codec = timingRef.current?.codec;
    const hevc = codec && ["hvc1", "hev1", "dvh1", "dvhe"].includes(codec);
    const prores = codec && ["apch", "apcn", "apcs", "apco", "ap4h"].includes(codec);
    if (hevc) setVideoError(`容器是 HEVC（${codec}）。Chrome 在很多系统上播不了，请转成 H.264 的 MP4。`);
    else if (prores) setVideoError("这像是 ProRes。浏览器播不了，请转成 H.264 的 MP4 或 VP9 的 WebM。");
    else setVideoError("浏览器解不出这条片。Chrome 里比较稳的是 H.264 的 MP4，以及 VP8 / VP9 的 WebM。文件没有上传。");
  }, []);

  const setIn = useCallback(() => {
    if (!timingRef.current?.reliable || frameRef.current == null) return;
    setInFrame(frameRef.current);
  }, []);
  const setOut = useCallback(() => {
    if (!timingRef.current?.reliable || frameRef.current == null) return;
    setOutFrame(frameRef.current);
  }, []);
  const clearMarks = useCallback(() => {
    setInFrame(null);
    setOutFrame(null);
  }, []);

  const createNote = useCallback(() => {
    if (!fileRef.current || !hydratedRef.current || busyRef.current) return;
    const live = timingRef.current;
    const index = live?.reliable ? frameRef.current : null;
    const seconds = live?.reliable && index != null ? (live.pts[index] ?? mediaTimeRef.current) : mediaTimeRef.current;
    const existing = notesRef.current.find((note) => isEmptyNote(note) && (live?.reliable ? note.frame === index : Math.abs(note.tSeconds - seconds) < 0.05));
    if (existing) {
      setSelectedId(existing.id);
      setTitleFocus((value) => value + 1);
      return;
    }
    const created = blankNote(live, index, seconds, { inFrame: inRef.current, outFrame: outRef.current });
    commitNotes([...notesRef.current, created]);
    setSelectedId(created.id);
    setTitleFocus((value) => value + 1);
  }, [commitNotes]);

  const patchNote = useCallback(
    (id: string, patch: Partial<Note>) => {
      const next = notesRef.current.map((note) => (note.id === id ? { ...note, ...patch, updatedAt: new Date().toISOString() } : note));
      commitNotes(next);
    },
    [commitNotes],
  );

  const deleteNote = useCallback(
    (id: string) => {
      const next = notesRef.current.filter((note) => note.id !== id);
      commitNotes(next);
      if (selectedIdRef.current === id) setSelectedId(next[next.length - 1]?.id ?? null);
    },
    [commitNotes],
  );

  const selectNote = useCallback(
    (id: string) => {
      setSelectedId(id);
      const note = notesRef.current.find((item) => item.id === id);
      if (!note || busyRef.current) return;
      if (note.frame != null && timingRef.current?.reliable) void goToFrame(note.frame);
      else void nudgeTo(note.tSeconds);
    },
    [goToFrame, nudgeTo],
  );

  const cycleNote = useCallback(
    (delta: number) => {
      const ordered = sortNotes(notesRef.current);
      if (!ordered.length) return;
      const current = ordered.findIndex((note) => note.id === selectedIdRef.current);
      const next = ordered[(current + delta + ordered.length) % ordered.length];
      selectNote(next.id);
    },
    [selectNote],
  );

  const addStroke = useCallback(
    (stroke: Stroke) => {
      if (!fileRef.current || !hydratedRef.current || busyRef.current) return;
      const live = timingRef.current;
      const index = live?.reliable ? frameRef.current : null;
      const seconds = live?.reliable && index != null ? (live.pts[index] ?? mediaTimeRef.current) : mediaTimeRef.current;
      const current = notesRef.current.find((note) => note.id === selectedIdRef.current);
      const sameFrame = !!current && (live?.reliable ? current.frame === index : Math.abs(current.tSeconds - seconds) < 0.05);
      if (current && sameFrame) {
        patchNote(current.id, { drawing: [...current.drawing, stroke] });
        return;
      }
      const created = blankNote(live, index, seconds, { inFrame: inRef.current, outFrame: outRef.current });
      created.drawing = [stroke];
      commitNotes([...notesRef.current, created]);
      setSelectedId(created.id);
      setTitleFocus((value) => value + 1);
    },
    [commitNotes, patchNote],
  );

  const undoStroke = useCallback(() => {
    const current = notesRef.current.find((note) => note.id === selectedIdRef.current);
    if (!current?.drawing.length) return;
    patchNote(current.id, { drawing: current.drawing.slice(0, -1) });
  }, [patchNote]);

  const clearDrawing = useCallback(() => {
    const current = notesRef.current.find((note) => note.id === selectedIdRef.current);
    if (!current) return;
    patchNote(current.id, { drawing: [] });
  }, [patchNote]);

  const applyMarks = useCallback(() => {
    const current = notesRef.current.find((note) => note.id === selectedIdRef.current);
    if (!current || !timingRef.current?.reliable) return;
    const range = orderedMarks(inRef.current, outRef.current);
    patchNote(current.id, range);
  }, [patchNote]);

  const clearNoteRange = useCallback(() => {
    const current = notesRef.current.find((note) => note.id === selectedIdRef.current);
    if (!current) return;
    patchNote(current.id, { inFrame: null, outFrame: null });
  }, [patchNote]);

  const markBusy = useCallback((value: string | null) => {
    busyRef.current = value != null;
    setBusy(value);
  }, []);

  const captureAll = useCallback(async () => {
    const video = videoRef.current;
    const stills = new Map<string, Uint8Array>();
    if (!video) return stills;
    const ordered = sortNotes(notesRef.current);
    const backFrame = frameRef.current;
    const backTime = mediaTimeRef.current;
    for (let i = 0; i < ordered.length; i++) {
      const note = ordered[i];
      markBusy(`正在截取静帧 ${i + 1} / ${ordered.length}`);
      if (note.frame != null && timingRef.current?.reliable) await goToFrame(note.frame);
      else await nudgeTo(note.tSeconds);
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      stills.set(note.id, await captureJpeg(video, note.drawing));
    }
    if (timingRef.current?.reliable && backFrame != null) await goToFrame(backFrame);
    else await nudgeTo(backTime);
    return stills;
  }, [goToFrame, nudgeTo, markBusy]);

  const makePacket = useCallback(
    async (withStills: boolean) => {
      const current = fileRef.current;
      if (!current) throw new Error("还没有打开视频。");
      const stills = withStills && notesRef.current.length ? await captureAll() : null;
      return buildPacket({
        videoName: current.name,
        videoSize: current.size,
        videoLastModified: current.lastModified,
        timing: timingRef.current,
        duration: Math.max(timingRef.current?.reliable ? timingRef.current.duration : 0, videoRef.current?.duration || 0),
        notes: notesRef.current,
        stills,
      });
    },
    [captureAll],
  );

  const exportZip = useCallback(async () => {
    if (!fileRef.current || busyRef.current) return;
    try {
      markBusy("正在整理审片包…");
      const packet = await makePacket(includeStills);
      downloadBytes(zipPacket(packet.files), `${packetBaseName(fileRef.current.name)}-审片包.zip`, "application/zip");
      setToast(includeStills ? "审片包已下载，里面有 Markdown、JSON 和静帧。" : "审片包已下载，这次没有静帧。");
    } catch (error) {
      setToast(error instanceof Error ? error.message : "导出失败。");
    } finally {
      markBusy(null);
    }
  }, [includeStills, makePacket, markBusy]);

  const exportFolder = useCallback(async () => {
    if (!fileRef.current || busyRef.current) return;
    if (!window.showDirectoryPicker) {
      setToast("这个浏览器不能选文件夹。请改用下载 ZIP，Chrome 可以写入文件夹。");
      return;
    }
    try {
      const dir = await window.showDirectoryPicker({ mode: "readwrite" });
      markBusy("正在整理审片包…");
      const packet = await makePacket(includeStills);
      markBusy("正在写入文件夹…");
      await writePacketFolder(dir, packet.files);
      setToast("已经写入所选文件夹：review.md、review.json，以及 frames/。");
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setToast(error instanceof Error ? error.message : "写入文件夹失败。");
    } finally {
      markBusy(null);
    }
  }, [includeStills, makePacket, markBusy]);

  const saveProject = useCallback(() => {
    const current = fileRef.current;
    if (!current) return;
    const desk: SavedDesk = {
      version: 1,
      app: "shenpian-tai",
      video: identityOf(current),
      notes: notesRef.current,
      selectedId: selectedIdRef.current,
      inFrame: inRef.current,
      outFrame: outRef.current,
      savedAt: Date.now(),
    };
    downloadBytes(new TextEncoder().encode(JSON.stringify(desk, null, 2)), `${packetBaseName(current.name)}.shenpian.json`, "application/json");
  }, []);

  const loadProjectText = useCallback(
    (text: string, sourceName: string) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        setToast("这个 JSON 解析不了。");
        return;
      }
      const project = projectFromUnknown(parsed);
      if (!project) {
        setToast("这不是审片台工程文件。");
        return;
      }
      commitNotes(project.notes);
      setSelectedId(project.selectedId);
      setInFrame(project.inFrame);
      setOutFrame(project.outFrame);
      const current = fileRef.current;
      if (current && (current.name !== project.video.name || current.size !== project.video.size)) {
        setProjectWarning(`工程记录的是「${project.video.name}」，当前打开的是「${current.name}」。意见已载入，请自己确认是不是同一条片子。`);
      } else if (!current) {
        setProjectWarning(`已读入「${sourceName}」。它记的是「${project.video.name}」，请再打开那条视频，意见才会和画面对上。`);
      } else {
        setProjectWarning(null);
        setToast(`已打开工程，${project.notes.length} 条意见。`);
      }
    },
    [commitNotes],
  );

  const loadProjectFile = useCallback(
    (next: File) => {
      void next.text().then((text) => loadProjectText(text, next.name));
    },
    [loadProjectText],
  );

  const onDragEnter = useCallback((event: DragEvent) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    dragDepth.current += 1;
    setDragging(true);
  }, []);
  const onDragOver = useCallback((event: DragEvent) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }, []);
  const onDragLeave = useCallback((event: DragEvent) => {
    event.preventDefault();
    dragDepth.current -= 1;
    if (dragDepth.current <= 0) {
      dragDepth.current = 0;
      setDragging(false);
    }
  }, []);
  const onDrop = useCallback(
    (event: DragEvent) => {
      event.preventDefault();
      dragDepth.current = 0;
      setDragging(false);
      const dropped = event.dataTransfer.files?.[0];
      if (!dropped) return;
      if (dropped.type.startsWith("video/") || /\.(mp4|m4v|mov|webm|mkv|ogg|ogv)$/i.test(dropped.name)) openFile(dropped);
      else if (dropped.name.endsWith(".json") || dropped.type.includes("json")) loadProjectFile(dropped);
      else setToast("请拖入视频，或一份 .shenpian.json 工程。");
    },
    [loadProjectFile, openFile],
  );

  useEffect(() => {
    const actions = {
      togglePlay,
      pause,
      faster,
      step,
      setIn,
      setOut,
      clearMarks,
      createNote,
      undoStroke,
      cycleNote,
      setHelpOpen,
    };
    const onKey = (event: KeyboardEvent) => {
      if (busyRef.current) return;
      const target = event.target as HTMLElement | null;
      const typing = !!target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        event.preventDefault();
        actions.createNote();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z" && !(typing && target?.tagName === "TEXTAREA")) {
        event.preventDefault();
        actions.undoStroke();
        return;
      }
      if (typing || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === " ") {
        event.preventDefault();
        actions.togglePlay();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        actions.step(event.shiftKey ? 10 : 1);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        actions.step(event.shiftKey ? -10 : -1);
      } else if (event.key === "j" || event.key === "J") actions.step(-1);
      else if (event.key === "k" || event.key === "K") actions.pause();
      else if (event.key === "l" || event.key === "L") actions.faster();
      else if (event.key === "i" || event.key === "I") actions.setIn();
      else if (event.key === "o" || event.key === "O") actions.setOut();
      else if (event.key === "x" || event.key === "X") actions.clearMarks();
      else if (event.key === "[") actions.cycleNote(-1);
      else if (event.key === "]") actions.cycleNote(1);
      else if (event.key === "?") actions.setHelpOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [togglePlay, pause, faster, step, setIn, setOut, clearMarks, createNote, undoStroke, cycleNote]);

  const timingLine = !file
    ? ""
    : loadingTiming
      ? "正在从容器读取逐帧时间表…"
      : timing?.reliable
        ? timing.notices[0] ?? "帧表已就绪。"
        : timing?.reason ?? "帧号不可靠。";

  const overlayStrokes = useMemo(() => {
    if (!selected) return [];
    if (timing?.reliable) return selected.frame === frame ? selected.drawing : [];
    return Math.abs(selected.tSeconds - mediaTime) < 0.05 ? selected.drawing : [];
  }, [selected, timing, frame, mediaTime]);

  return {
    videoRef,
    file,
    url,
    timing,
    timingLine,
    videoError,
    frame,
    mediaTime,
    timecode,
    settled,
    seekNote,
    playing,
    rate,
    duration,
    inFrame,
    outFrame,
    notes,
    selected,
    selectedId,
    tool,
    color,
    strokeWidth,
    hydrated,
    autosave,
    projectWarning,
    toast,
    busy,
    includeStills,
    titleFocus,
    dragging,
    helpOpen,
    loadingTiming,
    overlayStrokes,
    openFile,
    onDragEnter,
    onDragOver,
    onDragLeave,
    onDrop,
    onLoadedMetadata,
    onVideoError,
    setPlaying,
    togglePlay,
    step,
    jumpTo,
    seekTime: nudgeTo,
    setIn,
    setOut,
    clearMarks,
    selectNote,
    createNote,
    patchNote,
    deleteNote,
    addStroke,
    undoStroke,
    clearDrawing,
    applyMarks,
    clearNoteRange,
    setTool,
    setColor,
    setStrokeWidth,
    setIncludeStills,
    exportZip,
    exportFolder,
    saveProject,
    loadProjectFile,
    setHelpOpen,
    setToast,
    canFolder: typeof window !== "undefined" && typeof window.showDirectoryPicker === "function",
    placed: noteTiming(timing?.reliable ? frame : null, mediaTime, timing),
  };
}
