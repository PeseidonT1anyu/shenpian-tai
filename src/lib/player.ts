import { frameIndexAtTime, seekTimeForFrame, type VideoTiming } from "./timing";

export function seekMedia(video: HTMLVideoElement, time: number): Promise<void> {
  const duration = Number.isFinite(video.duration) ? video.duration : time;
  const ceiling = duration > 0.05 ? Math.max(0, duration - 0.0005) : Math.max(0, time);
  const target = Math.min(Math.max(0, time), ceiling);
  if (Math.abs(video.currentTime - target) < 0.0004) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      window.clearTimeout(timer);
      video.removeEventListener("seeked", finish);
      resolve();
    };
    const timer = window.setTimeout(finish, 1000);
    video.addEventListener("seeked", finish);
    try {
      video.currentTime = target;
    } catch {
      finish();
    }
  });
}

function nextPresentedTime(video: HTMLVideoElement): Promise<number | null> {
  return new Promise((resolve) => {
    let finished = false;
    let handle = 0;
    const finish = (value: number | null) => {
      if (finished) return;
      finished = true;
      window.clearTimeout(timer);
      resolve(value);
    };
    const timer = window.setTimeout(() => {
      if (handle) video.cancelVideoFrameCallback?.(handle);
      finish(null);
    }, 450);
    if (typeof video.requestVideoFrameCallback !== "function") {
      finish(video.currentTime);
      return;
    }
    handle = video.requestVideoFrameCallback((_now, metadata) => finish(metadata.mediaTime));
  });
}

/** Seek until the presented frame's media time maps back to `index`, or report the frame actually shown. */
export async function landOnFrame(
  video: HTMLVideoElement,
  timing: VideoTiming,
  index: number,
): Promise<{ index: number; confirmed: boolean }> {
  const target = Math.min(timing.count - 1, Math.max(0, index));
  const fractions = [0.45, 0.22, 0.72, 0.58, 0.12];
  let last = target;
  for (const frac of fractions) {
    await seekMedia(video, seekTimeForFrame(timing.pts, timing.dur, target, frac));
    const presented = await nextPresentedTime(video);
    if (presented == null) continue;
    const got = frameIndexAtTime(timing.pts, presented);
    last = got;
    if (got === target) return { index: target, confirmed: true };
  }
  return { index: last, confirmed: last === target };
}
