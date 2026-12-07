import { spawn } from "node:child_process";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { strFromU8, unzipSync } from "fflate";
import puppeteer from "puppeteer-core";

const root = new URL("..", import.meta.url);
const fixture = new URL("../fixtures/cfr24-bframes.mp4", import.meta.url);
const webm = new URL("../fixtures/vp9.webm", import.meta.url);
const shots = "/tmp/shenpian-shots";
mkdirSync(shots, { recursive: true });

const chrome = ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((path) => existsSync(path));
if (!chrome) throw new Error("找不到 Chrome，无法做浏览器验收。");

const preview = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", "4173", "--strictPort"], {
  cwd: fileURLToPath(root),
  stdio: "pipe",
});
preview.stdout?.on("data", (chunk) => process.stdout.write(chunk));
preview.stderr?.on("data", (chunk) => process.stderr.write(chunk));

async function waitForServer() {
  for (let i = 0; i < 50; i++) {
    try {
      const response = await fetch("http://127.0.0.1:4173/");
      if (response.ok) return;
    } catch {
      // preview is still booting
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("预览服务器没有起来");
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function readBits(page) {
  return page.evaluate(() => {
    const video = document.querySelector("video");
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(video, 0, 0);
    let value = 0;
    const pixels = [];
    for (let i = 0; i < 8; i++) {
      const data = ctx.getImageData(i * 32 + 16, 16, 1, 1).data;
      const lum = data[0] * 0.2126 + data[1] * 0.7152 + data[2] * 0.0722;
      pixels.push(Math.round(lum));
      if (lum > 128) value += 1 << i;
    }
    const frame = document.querySelector("[data-testid='frame-index']");
    return { value, pixels, time: video.currentTime, shown: frame?.dataset.frame ?? null };
  });
}

async function waitFrame(page, index) {
  try {
    await page.waitForFunction(
      (n) => {
        const el = document.querySelector("[data-testid='frame-index']");
        return el?.dataset.settled === "true" && el.dataset.frame === String(n);
      },
      { timeout: 5000 },
      index,
    );
  } catch (error) {
    const info = await readBits(page);
    throw new Error(`停不到第 ${index} 帧：${JSON.stringify(info)} (${error instanceof Error ? error.message : error})`);
  }
}

const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--autoplay-policy=no-user-gesture-required"],
});

try {
  await waitForServer();
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  page.setDefaultNavigationTimeout(15000);
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
  await page.goto("http://127.0.0.1:4173/", { waitUntil: "domcontentloaded" });
  await page.screenshot({ path: `${shots}/01-empty.png` });
  const emptyText = await page.$eval("h1", (node) => node.textContent);
  assert(emptyText?.includes("把成片拖到这里"), "空状态文案不对");

  const input = await page.$("[data-testid='video-input']");
  await input.uploadFile(fileURLToPath(fixture));
  await page.waitForFunction(() => document.querySelector("[data-testid='timing-status']")?.textContent?.includes("24"), { timeout: 8000 });
  await waitFrame(page, 0);
  await page.click("[data-testid='play']");
  await page.waitForFunction(() => {
    const video = document.querySelector("video");
    return video && video.currentTime > 0.15;
  }, { timeout: 4000 });
  await page.click("[data-testid='play']");
  await page.waitForFunction(() => document.querySelector("video")?.paused, { timeout: 2000 });
  await page.click("[data-testid='timing-status']");
  await page.click("[data-testid='jump-frame']", { clickCount: 3 });
  await page.type("[data-testid='jump-frame']", "0");
  await page.click("[data-testid='jump-go']");
  await waitFrame(page, 0);

  const mismatches = [];
  for (let i = 0; i < 48; i++) {
    if (i > 0) {
      await page.click("[data-testid='next-frame']");
      await waitFrame(page, i);
    }
    const bits = await readBits(page);
    if (bits.value !== i) mismatches.push({ want: i, ...bits });
  }
  if (mismatches.length) {
    throw new Error(`画面和帧号不一致：${JSON.stringify(mismatches.slice(0, 8))}`);
  }

  await page.click("[data-testid='jump-frame']");
  await page.type("[data-testid='jump-frame']", "10");
  await page.click("[data-testid='jump-go']");
  await waitFrame(page, 10);
  await page.click("[data-testid='timing-status']");

  await page.keyboard.press("i");
  await page.click("[data-testid='next-frame']");
  await waitFrame(page, 11);
  await page.keyboard.press("o");
  await page.click("[data-testid='prev-frame']");
  await waitFrame(page, 10);

  await page.click("[data-testid='tool-rect']");
  const canvas = await page.$("[data-testid='overlay']");
  const box = await canvas.boundingBox();
  assert(box && box.width > 20 && box.height > 8, "标注画布没有盖住画面");
  await page.mouse.move(box.x + box.width * 0.12, box.y + box.height * 0.62);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.86, box.y + box.height * 0.9, { steps: 8 });
  await page.mouse.up();

  await page.waitForSelector("[data-testid='note-title']");
  await page.click("[data-testid='note-title']", { clickCount: 3 });
  await page.type("[data-testid='note-title']", "第10帧方框");
  await page.click("[data-testid='note-body']");
  await page.type("[data-testid='note-body']", "画面下方加了红框。");
  await page.click("[data-testid='category-画面']");
  await page.click("[data-testid='note-tag']");
  await page.type("[data-testid='note-tag']", "标注");
  await page.keyboard.press("Enter");
  await page.click("[data-testid='apply-range']");

  await page.click("[data-testid='next-frame']");
  await waitFrame(page, 11);
  await page.click("[data-testid='note-item']");
  await waitFrame(page, 10);
  const title = await page.$eval("[data-testid='note-title']", (node) => node.value);
  assert(title === "第10帧方框", `意见标题不对：${title}`);

  await page.screenshot({ path: `${shots}/02-review.png` });
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
  await page.screenshot({ path: `${shots}/03-narrow.png` });
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });

  await page.evaluate(() => {
    const orig = URL.createObjectURL;
    URL.createObjectURL = function (blob) {
      if (blob && blob.type === "application/zip") window.__zipBlob = blob;
      return orig.call(URL, blob);
    };
  });
  await page.click("[data-testid='export-zip']");
  await page.waitForFunction(() => window.__zipBlob, { timeout: 20000 });
  const zipped = Buffer.from(
    await page.evaluate(async () => {
      const bytes = new Uint8Array(await window.__zipBlob.arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(binary);
    }),
    "base64",
  );
  const files = unzipSync(new Uint8Array(zipped));
  const markdown = strFromU8(files["review.md"]);
  const document = JSON.parse(strFromU8(files["review.json"]));
  assert(markdown.includes("## 00:00:00:10  (frame 10)"), `Markdown 标题不对：\n${markdown}`);
  assert(document.video === "cfr24-bframes.mp4", "JSON video 字段不对");
  assert(document.fps === 24, `fps 应为 24，实际 ${document.fps}`);
  assert(document.notes.length === 1, "意见条数不对");
  const note = document.notes[0];
  assert(note.frame === 10, `JSON frame=${note.frame}`);
  assert(Math.abs(note.t_seconds - 10 / 24) < 0.001, `t_seconds=${note.t_seconds}`);
  assert(note.in_frame === 10 && note.out_frame === 11, `范围 ${note.in_frame}-${note.out_frame}`);
  assert(note.title === "第10帧方框" && note.comment.includes("红框"), "JSON 正文不对");
  assert(note.tags.includes("标注") && note.category === "画面", "标签或分类不对");
  assert(note.drawing?.[0]?.tool === "rect", "JSON 里没有方框");
  assert(note.screenshot === "frames/frame_000010.jpg", note.screenshot);
  const jpeg = files[note.screenshot];
  assert(jpeg?.[0] === 0xff && jpeg?.[1] === 0xd8, "静帧不是 JPEG");
  writeFileSync("/tmp/shenpian-frame.jpg", jpeg);
  execFileSync("ffmpeg", ["-y", "-v", "error", "-i", "/tmp/shenpian-frame.jpg", "-f", "rawvideo", "-pix_fmt", "rgb24", "/tmp/shenpian-frame.rgb"]);
  const rgb = readFileSync("/tmp/shenpian-frame.rgb");
  const width = 256;
  const height = 64;
  let decoded = 0;
  for (let i = 0; i < 8; i++) {
    const offset = (16 * width + (i * 32 + 16)) * 3;
    const lum = rgb[offset] * 0.2126 + rgb[offset + 1] * 0.7152 + rgb[offset + 2] * 0.0722;
    if (lum > 128) decoded += 1 << i;
  }
  assert(decoded === 10, `静帧画面不是第 10 帧，解出 ${decoded}`);
  let foundStroke = false;
  for (let y = 30; y < height && !foundStroke; y++) {
    for (let x = 20; x < width - 20; x++) {
      const offset = (y * width + x) * 3;
      if (rgb[offset] > 180 && rgb[offset] > rgb[offset + 1] + 15) {
        foundStroke = true;
        break;
      }
    }
  }
  assert(foundStroke, "静帧上看不到红框");
  console.log("静帧与审片包一致，开始检查刷新恢复");

  await page.waitForFunction(() => document.querySelector("[data-testid='autosave']")?.textContent?.includes("已自动保存"), { timeout: 4000 });
  await page.reload({ waitUntil: "domcontentloaded" });
  const inputAgain = await page.$("[data-testid='video-input']");
  await inputAgain.uploadFile(fileURLToPath(fixture));
  await page.waitForFunction(() => [...document.querySelectorAll("[data-testid='note-item']")].some((node) => node.textContent?.includes("第10帧方框")), {
    timeout: 8000,
  });

  console.log("刷新后意见还在");
  await page.reload({ waitUntil: "domcontentloaded" });
  const webmInput = await page.$("[data-testid='video-input']");
  await webmInput.uploadFile(fileURLToPath(webm));
  await page.waitForFunction(() => {
    const banner = document.querySelector("[data-testid='timing-banner']");
    const frame = document.querySelector("[data-testid='frame-index']");
    return banner && /WebM|Matroska|不可靠/.test(banner.textContent || "") && frame?.dataset.reliable === "false" && frame.dataset.frame === "";
  }, { timeout: 8000 });
  console.log("WebM 被标成帧号不可靠");

  console.log("浏览器验收通过：48 帧逐帧一致，意见、标注、ZIP 和刷新恢复都对得上。");
} finally {
  await browser.close();
  preview.kill("SIGTERM");
}

function fileURLToPath(url) {
  return decodeURIComponent(url.pathname);
}
