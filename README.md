# 审片台

个人用的本地看片台。把成片拖进来，逐帧停住，写下修改意见，在画面上画两笔，再导出一份给 AI 或同事看的审片包。

视频文件不会上传。播放用浏览器自己的解码器，意见存在这台浏览器里，也可以存成一份工程 JSON 带走。

## 跑起来

需要 Node.js 20 或更新。

```bash
npm install
npm run dev
```

浏览器打开 <http://127.0.0.1:5173> 。建议用 Chrome。

生产构建：

```bash
npm run build
npm run preview
```

预览地址是 <http://127.0.0.1:4173> 。

## 怎么用

1. 把视频拖进页面，或点「打开视频」。文件只在本机播放。
2. 空格播放 / 暂停。`←` `→` 逐帧，按住 Shift 一次跳 10 帧。`J` 上一帧，`K` 暂停，`L` 播放，连按 `L` 升到 2×、4×。
3. 时间码和帧号显示在画面左下和走带条上。帧号从 0 开始，按容器里的呈现顺序计数。
4. 「在此帧新建」写一条修改意见：标题、分类、Markdown 正文、标签。`I` / `O` 设入点和出点，再点「写入这条」把范围记到当前意见上。
5. 左侧画笔、箭头、方框直接画在暂停的那一帧上。画第一笔时，如果这一帧还没有选中的意见，会自动新建一条。
6. 时间线上的钉子可以跳回那一帧。
7. 「下载 ZIP」得到审片包。「写入文件夹」在 Chrome 里把同样的文件写到你选的目录。「保存工程」下载 `.shenpian.json`，换一台电脑时用「打开工程」接上。

刷新页面不会把意见清掉。重新打开**同一个文件**（文件名和大小一致）会自动恢复。

## 审片包里有什么

```text
review.md
review.json
frames/frame_000010.jpg
```

`review.md` 按播放顺序排列。恒定整数帧率时，每条意见的标题像这样：

```markdown
## 00:00:00:10  (frame 10)
```

`review.json` 至少包含：

```json
{
  "video": "demo.mp4",
  "fps": 24,
  "duration": 2,
  "notes": [
    {
      "id": "…",
      "frame": 10,
      "timecode": "00:00:00:10",
      "t_seconds": 0.416667,
      "in_frame": 10,
      "out_frame": 12,
      "title": "脸部过曝",
      "comment": "左边压一点高光。",
      "tags": ["曝光"],
      "category": "画面",
      "drawing": [],
      "screenshot": "frames/frame_000010.jpg"
    }
  ]
}
```

静帧是带标注的 JPEG。取消勾选「静帧」则包里只有 Markdown 和 JSON。

## 帧号怎么来的

帧号不是 `当前时间 × 某个假定帧率`。

- MP4 / MOV：读取 `stts`、`ctts` 和编辑列表，得到每一帧的真实呈现时间，再按呈现顺序编号。有 B 帧时按合成时间而不是解码顺序。
- 恒定帧率：时间码 `时:分:秒:帧` 由帧序号和名义整数帧率推出。24、25、30 就是这个数。23.976（`24000/1001`）和 29.97 按 24 或 30 **非丢帧**计数，和墙钟会有缓慢差别。JSON 里的 `t_seconds` 始终是容器时间戳。
- 可变帧率：帧号仍然有效。时间码改成 `时:分:秒.毫秒`，对应那一帧自己的时间戳，不会折成一个固定 fps。`fps` 写成 `null`。
- 读不到可靠帧表时（WebM / Matroska、分段 MP4、损坏的 moov）：界面直接说明原因。可以按媒体时间写意见，但 `frame` 和 `fps` 留空，不会冒充帧号。

第一帧的时间戳如果不是 0，通常是因为文件没有用编辑列表去掉编码器延迟。帧号仍从呈现顺序的第一帧算起，界面会注明。

## 浏览器和编码

Chrome 一般能播：

- H.264（AVC）的 MP4 / MOV
- VP8、VP9 的 WebM

经常播不了，或播了也对不齐帧：

- HEVC / H.265
- ProRes、DNxHD 和其他专业编码
- 部分手机会把视频做成 HEVC 或分段 MP4

WebM 能播，但本工具不从 Matroska 里猜逐帧时间表，所以帧号会标成不可靠。要逐帧审，请先转成恒定帧率的 H.264 MP4，例如：

```bash
ffmpeg -i 原片.mov -c:v libx264 -pix_fmt yuv420p -c:a aac 成片.mp4
```

倒放没有做。浏览器的 `playbackRate` 不支持可靠的反向播放，`J` 就是退一帧。

## 检查

```bash
npm test
npm run verify
```

`npm test` 用仓库里的小样片对照 ffprobe 的呈现时间，并检查审片包的 Markdown / JSON。`npm run verify` 还会用本机 Chrome 把样片逐帧点一遍：样片每一帧用明暗块编码了帧号，测试会读画面上的像素，确认停住的帧、导出的 JPEG 和 JSON 里的 `frame` 是同一个数。这一步需要已安装的 Chrome。

样片可以用 `bash scripts/make-fixtures.sh` 重新生成（需要 ffmpeg）。

## 许可

MIT。见 [LICENSE](LICENSE)。

界面和实现是新写的，没有把别的审片软件嵌进来。交互上参考了这几件作品里已经公开的做法：本地拖入视频、时间线上的 Markdown 意见、画在帧上的标注，以及「帧序号才是准的、导出不要拿假定帧率去乘时间」。

## English

Shenpian Tai is a local review desk. Drop in a video, step by frames, write notes, draw on the paused frame, and export `review.md`, `review.json`, and annotated JPEGs. The file stays on your machine.

Frame numbers come from the MP4 sample table (presentation order, edit list included). If the container timing cannot be read, the UI says so and leaves `fps` / `frame` empty instead of inventing `time * assumed fps`. Use Chrome with H.264 MP4 or VP8/VP9 WebM.

```bash
npm install
npm run dev
```

Open <http://127.0.0.1:5173>.
