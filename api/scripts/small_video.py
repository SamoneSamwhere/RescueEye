"""
Makes smaller copies of drone videos for uploading, keeping their GPS.

    cd api
    .venv\\Scripts\\python.exe -m scripts.small_video "D:\\footage" "D:\\footage-small"

The first path is a video or a folder of them. Each copy is at most 1080p, and
the drone's flight log goes into it as a subtitle track in DJI's caption
format, which the API already reads. (Converting a video normally drops DJI's
own data track, and the location with it.) Copies that exist are left alone.
"""
from __future__ import annotations

import argparse
import subprocess
import sys
import tempfile
from pathlib import Path

import imageio_ffmpeg

from services.location.video_location import read_location

VIDEO_EXTS = {".mp4", ".mov"}


def _clock(t: float) -> str:
    ms = round(t * 1000)
    return f"{ms // 3600000:02}:{ms // 60000 % 60:02}:{ms // 1000 % 60:02},{ms % 1000:03}"


def to_srt(track: list[list]) -> str:
    """A flight track as DJI-style captions (video_location.parse_srt reads them back)."""
    blocks = []
    for i, (t, lat, lng, alt, *pitch) in enumerate(track):
        # The last one stays inside the final frame, or the copy would outlast its picture.
        end = track[i + 1][0] if i + 1 < len(track) else t + 0.01
        height = "" if alt is None else f" [rel_alt: {alt:.1f}]"
        tilt = f" [gb_pitch: {pitch[0]:.1f}]" if pitch else ""
        blocks.append(f"{i + 1}\n{_clock(t)} --> {_clock(end)}\n[latitude: {lat:.7f}] [longitude: {lng:.7f}]{height}{tilt}\n")
    return "\n".join(blocks)


def make_small(src: Path, dest: Path) -> int:
    """Writes the copy and returns how many GPS points it carries."""
    geo = read_location(src)
    track = geo.track if geo else []
    part = dest.with_name(dest.stem + ".part.mp4")
    with tempfile.TemporaryDirectory() as tmp:
        cmd = [imageio_ffmpeg.get_ffmpeg_exe(), "-nostdin", "-loglevel", "error", "-y", "-i", str(src)]
        if track:
            srt = Path(tmp) / "track.srt"
            srt.write_text(to_srt(track), encoding="utf-8")
            cmd += ["-i", str(srt)]
        cmd += ["-map", "0:v:0", "-map", "0:a?", "-map_metadata", "0",
                "-vf", "scale='min(1920,iw)':-2:flags=lanczos",
                "-c:v", "libx264", "-preset", "medium", "-crf", "23", "-maxrate", "10M", "-bufsize", "20M",
                "-pix_fmt", "yuv420p", "-c:a", "copy"]
        if track:
            cmd += ["-map", "1:0", "-c:s", "mov_text"]
        cmd += ["-movflags", "+faststart", str(part)]
        try:
            subprocess.run(cmd, check=True)
            part.replace(dest)
        finally:
            part.unlink(missing_ok=True)
    return len(track)


def main() -> int:
    ap = argparse.ArgumentParser(description="Smaller copies of drone videos, with their GPS kept.")
    ap.add_argument("source", type=Path, help="a video, or a folder of videos")
    ap.add_argument("out", type=Path, help="folder for the copies")
    args = ap.parse_args()

    videos = [args.source] if args.source.is_file() else sorted(
        p for p in args.source.glob("*") if p.suffix.lower() in VIDEO_EXTS)
    if not videos:
        print(f"No videos found in {args.source}")
        return 1
    args.out.mkdir(parents=True, exist_ok=True)

    failed = 0
    for src in videos:
        dest = args.out / f"{src.stem}_small.mp4"
        if dest.exists():
            print(f"{dest.name}: already there, skipped")
            continue
        try:
            points = make_small(src, dest)
        except subprocess.CalledProcessError:
            print(f"{src.name}: could not be converted")
            failed += 1
            continue
        mb = [p.stat().st_size / 1e6 for p in (src, dest)]
        gps = f"{points} GPS points" if points else "NO GPS in the original"
        print(f"{dest.name}: {mb[0]:.0f} MB -> {mb[1]:.0f} MB, {gps}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
