#!/usr/bin/env bash
# Regenerates the tiny fixtures used by unit tests. Requires ffmpeg and ffprobe.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/fixtures"
TMP="$(mktemp -d)"
mkdir -p "$OUT" "$TMP/frames"

ffmpeg -y -f lavfi -i "nullsrc=s=256x64:r=24:d=2" \
  -vf "format=yuv420p,geq=lum='gte(mod(floor(N/pow(2,floor(X/32))),2),1)*255':cb=128:cr=128" \
  -c:v libx264 -pix_fmt yuv420p -g 12 -bf 2 "$TMP/cfr24.mp4"

ffmpeg -y -i "$TMP/cfr24.mp4" -c copy -movflags +faststart "$TMP/faststart.mp4"

ffmpeg -y -f lavfi -i "nullsrc=s=160x40:r=24000/1001:d=2.002" -frames:v 48 \
  -c:v libx264 -pix_fmt yuv420p -g 12 -bf 2 "$TMP/ntsc.mp4"

ffmpeg -y -f lavfi -i "nullsrc=s=64x64:r=25:d=1" -frames:v 25 \
  -c:v libx264 -pix_fmt yuv420p -g 10 -bf 2 -use_editlist 0 "$TMP/noelst.mp4"

ffmpeg -y -f lavfi -i "testsrc=s=64x64:r=24:d=1" -f lavfi -i "sine=f=440:d=1" \
  -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest -frames:v 24 "$TMP/audio.mp4"

ffmpeg -y -f lavfi -i "nullsrc=s=32x32:r=1:d=6" \
  -vf "format=rgb24,geq=r='N*30':g=0:b=0" -frames:v 6 "$TMP/frames/f%02d.png"
# image2 starts at 1
i=0
for f in "$TMP"/frames/f*.png; do
  cp "$f" "$TMP/frames/n$(printf '%02d' "$i").png"
  i=$((i + 1))
done
cat > "$TMP/frames/list.txt" << 'EOF'
ffconcat version 1.0
file n00.png
duration 0.040
file n01.png
duration 0.080
file n02.png
duration 0.040
file n03.png
duration 0.120
file n04.png
duration 0.040
file n05.png
duration 0.050
file n05.png
EOF
ffmpeg -y -f concat -i "$TMP/frames/list.txt" -fps_mode vfr -c:v libx264 -pix_fmt yuv420p -g 3 -bf 0 "$TMP/vfr.mp4"

ffmpeg -y -f lavfi -i "nullsrc=s=32x32:r=24:d=0.5" -frames:v 12 \
  -c:v libx264 -pix_fmt yuv420p -movflags frag_keyframe+empty_moov+default_base_moof "$TMP/frag.mp4"

ffmpeg -y -f lavfi -i "testsrc=s=64x64:r=24:d=0.5" -frames:v 12 \
  -c:v libvpx-vp9 -crf 40 -b:v 0 "$TMP/vp9.webm"

cp "$TMP/cfr24.mp4" "$OUT/cfr24-bframes.mp4"
cp "$TMP/faststart.mp4" "$OUT/faststart.mp4"
cp "$TMP/ntsc.mp4" "$OUT/ntsc-23976.mp4"
cp "$TMP/noelst.mp4" "$OUT/no-edit-list.mp4"
cp "$TMP/audio.mp4" "$OUT/with-audio.mp4"
cp "$TMP/vfr.mp4" "$OUT/vfr.mp4"
cp "$TMP/frag.mp4" "$OUT/fragmented.mp4"
cp "$TMP/vp9.webm" "$OUT/vp9.webm"

for name in cfr24-bframes faststart ntsc-23976 no-edit-list with-audio vfr; do
  ffprobe -v error -select_streams v:0 \
    -show_entries frame=best_effort_timestamp_time,duration_time \
    -of csv=p=0 "$OUT/$name.mp4" > "$OUT/$name.pts.csv"
done

echo "fixtures refreshed in $OUT"
