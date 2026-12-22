"""Assemble the demo video from the live capture: title card + 7 recorded scenes + end card, macOS `say` voiceover,
captions burned in with Pillow overlays. Also renders the 3:2 thumbnail. Run from repo root after video/capture.mjs.
Output: video/receipts-demo.mp4, video/thumbnail.png"""
import json, os, re, subprocess
from PIL import Image, ImageDraw, ImageFont

W, H, FPS = 1920, 1080, 30
SUP = "/System/Library/Fonts/Supplemental/"
F_B, F_R = SUP + "Arial Bold.ttf", SUP + "Arial.ttf"
MONO = "/System/Library/Fonts/Menlo.ttc"
EMOJI = "/System/Library/Fonts/Apple Color Emoji.ttc"
font = lambda p, s: ImageFont.truetype(p, s)
dur = lambda f: float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]))
def run(a): subprocess.run(a, check=True, capture_output=True)

BG, INK, MUTED, PINK, YEL = (23, 32, 27), (238, 242, 234), (159, 176, 164), (255, 92, 138), (255, 209, 102)
lines = [l.strip() for l in open("video/lines.txt") if l.strip()]
marks = json.load(open("video/marks.json"))
frames = json.load(open("video/raw/frames.json"))
vo = [f"video/vo{i + 1}.aiff" for i in range(len(lines))]
os.makedirs("video/seg", exist_ok=True); os.makedirs("video/cap", exist_ok=True)


def emoji(img, ch, xy, size):
    e = Image.new("RGBA", (220, 220), (0, 0, 0, 0))
    ImageDraw.Draw(e).text((0, 0), ch, font=font(EMOJI, 160), embedded_color=True)
    e = e.crop(e.getbbox()).resize((size, size), Image.LANCZOS)
    img.alpha_composite(e, xy) if img.mode == "RGBA" else img.paste(e, xy, e)


def card(path, title, sub, small="", face=False, size=(W, H)):
    w, h = size
    img = Image.new("RGBA", size, BG + (255,))
    d = ImageDraw.Draw(img)
    for y in range(h):  # soft top glow
        k = max(0, 1 - y / (h * 0.8)); d.line([(0, y), (w, y)], fill=(int(23 + 14 * k), int(32 + 21 * k), int(27 + 16 * k), 255))
    s = w / 1920
    if face: emoji(img, "🧑\u200d🏫", (int(w / 2 - 90 * s), int(h * 0.16)), int(180 * s))
    ft, fs, fm = font(F_B, int(96 * s)), font(F_R, int(44 * s)), font(MONO, int(32 * s))
    y = int(h * 0.16 + 220 * s) if face else int(h * 0.36)
    for i, part in enumerate(title.split("|")):
        col = PINK if i % 2 else INK
        tw = d.textlength(title.replace("|", ""), font=ft)
    x = (w - tw) / 2
    for i, part in enumerate(title.split("|")):
        d.text((x, y), part, font=ft, fill=PINK if i % 2 else INK); x += d.textlength(part, font=ft)
    y += int(130 * s)
    for ln in sub.split("\n"):
        d.text(((w - d.textlength(ln, font=fs)) / 2, y), ln, font=fs, fill=(211, 220, 207)); y += int(60 * s)
    if small:
        y += int(24 * s)
        for ln in small.split("\n"):
            d.text(((w - d.textlength(ln, font=fm)) / 2, y), ln, font=fm, fill=YEL); y += int(48 * s)
    img.convert("RGB").save(path)


def caption_png(path, text):
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    f = font(F_B, 44)
    words, rows, cur = text.split(), [], ""
    for w_ in words:
        t = (cur + " " + w_).strip()
        if d.textlength(t, font=f) > 1500: rows.append(cur); cur = w_
        else: cur = t
    rows.append(cur)
    y = H - 70 - 62 * len(rows)
    bw = max(d.textlength(r, font=f) for r in rows) + 60
    d.rounded_rectangle([(W - bw) / 2, y - 18, (W + bw) / 2, H - 52], 16, fill=(0, 0, 0, 185))
    for r in rows:
        d.text(((W - d.textlength(r, font=f)) / 2, y), r, font=f, fill=(255, 255, 255)); y += 62
    img.save(path)


def captions_for(i, text, length, offset=0.3):
    """Split a VO line into sentence chunks timed by character count across the VO's duration."""
    parts = [p.strip() for p in re.split(r"(?<=[.!?])\s+", re.sub(r"A\.I\.", "AI", re.sub(r"A\.I\.(\s+[A-Z])", r"AI.\1", text))) if p.strip()]
    total, t, out = sum(len(p) for p in parts), offset, []
    v = dur(vo[i])
    for j, p in enumerate(parts):
        d_ = v * len(p) / total
        png = f"video/cap/c{i}_{j}.png"; caption_png(png, p)
        out.append((png, t, min(length, t + d_ + (0.25 if j == len(parts) - 1 else 0))))
        t += d_
    return out


def encode(seg, inputs_concat, length, i, caps):
    """inputs_concat: ffconcat file for video. Adds VO i and caption overlays, pads to length."""
    args = ["ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", inputs_concat, "-i", vo[i]]
    for png, _, _ in caps: args += ["-i", png]
    fc = f"[0:v]scale={W}:{H}:flags=lanczos,fps={FPS},format=yuv420p,tpad=stop_mode=clone:stop_duration=30[v0]"
    last = "v0"
    for k, (_, a, b) in enumerate(caps):
        fc += f";[{last}][{k + 2}:v]overlay=0:0:enable='between(t,{a:.2f},{b:.2f})'[v{k + 1}]"; last = f"v{k + 1}"
    fc += f";[1:a]adelay=300|300,apad,atrim=0:{length:.2f},aresample=48000[a]"
    args += ["-filter_complex", fc, "-map", f"[{last}]", "-map", "[a]", "-t", f"{length:.2f}", "-c:v", "libx264", "-preset", "medium", "-crf", "18",
             "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-ac", "2", seg]
    run(args)


def still_concat(path, img, length):
    open(path, "w").write(f"ffconcat version 1.0\nfile '{os.path.abspath(img)}'\nduration {length:.3f}\nfile '{os.path.abspath(img)}'\n")


def frames_concat(path, m, length, hold_at=None):
    fr = [f for f in frames if m["start"] <= f["t"] <= m["end"]]
    lines_, extra = ["ffconcat version 1.0"], max(0.0, length - (m["end"] - m["start"]))
    for k, f in enumerate(fr):
        nxt = fr[k + 1]["t"] if k + 1 < len(fr) else m["end"]
        d_ = max(1 / FPS, nxt - f["t"])
        if hold_at is not None and f["name"] == hold_at: d_ += extra; extra = 0
        lines_ += [f"file '{os.path.abspath(f['name'])}'", f"duration {d_:.4f}"]
    lines_[-1] = f"duration {float(lines_[-1].split()[1]) + extra:.4f}"
    lines_.append(f"file '{os.path.abspath(fr[-1]['name'])}'")
    open(path, "w").write("\n".join(lines_) + "\n")


# --- cards
card("video/title.png", "Receipts: |the viva game", "Can you defend your own code?", "LARPATHON 2026 · Turn your real problem into a playable game")
card("video/endcard.png", "The more you LARP, |the less you pass.", "Play: receipts-rho-one.vercel.app", "github.com/shineyrbl-byte/receipts\nopen-weight gpt-oss-120b on Groq · free tier")
card("video/thumbnail.png", "Receipts: |the viva game", "An AI professor grills you on your own code.\nBluff and you lose. Say \"I don't know\" and you live.", "", size=(1500, 1000))

segs = []
# title (silent 2.6 s)
still_concat("video/seg/title.txt", "video/title.png", 2.6)
run(["ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", "video/seg/title.txt", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", "2.6",
     "-vf", f"scale={W}:{H},fps={FPS},format=yuv420p", "-c:v", "libx264", "-crf", "18", "-c:a", "aac", "-ar", "48000", "-ac", "2", "-shortest", "video/seg/s00.mp4"])
segs.append("video/seg/s00.mp4")

_b = next(x for x in marks if x["k"] == "build")
HOLD = {"build": min((f for f in frames if f["t"] <= _b["end"] - 0.75), key=lambda f: _b["end"] - 0.75 - f["t"])["name"]}  # last loading-log frame
for i, m in enumerate(marks):
    length = max(m["end"] - m["start"], dur(vo[i]) + 0.9)
    cc = f"video/seg/s{i + 1:02}.txt"
    frames_concat(cc, m, length, HOLD.get(m["k"]))
    encode(f"video/seg/s{i + 1:02}.mp4", cc, length, i, captions_for(i, lines[i], length))
    segs.append(f"video/seg/s{i + 1:02}.mp4"); print(m["k"], round(length, 1))

# end card with the last VO line
i = len(marks); length = dur(vo[i]) + 1.6
still_concat("video/seg/end.txt", "video/endcard.png", length)
encode("video/seg/s99.mp4", "video/seg/end.txt", length, i, captions_for(i, lines[i], length))
segs.append("video/seg/s99.mp4")

open("video/seg/all.txt", "w").write("\n".join(f"file '{os.path.abspath(s)}'" for s in segs) + "\n")
run(["ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", "video/seg/all.txt", "-c", "copy", "-movflags", "+faststart", "video/receipts-demo.mp4"])
print("total", round(dur("video/receipts-demo.mp4"), 1), "s")
