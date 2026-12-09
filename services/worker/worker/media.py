"""FFmpeg / audio helpers."""

from __future__ import annotations

import json
import shutil
import subprocess
import wave
from collections.abc import Iterator

import numpy as np

from .layout import FPS, HEIGHT, SAMPLE_RATE, WIDTH


class MediaError(RuntimeError):
    pass


def _bin(name: str) -> str:
    path = shutil.which(name)
    if not path:
        raise MediaError(f"{name} not found on PATH")
    return path


def ffmpeg() -> str:
    return _bin("ffmpeg")


def ffprobe() -> str:
    return _bin("ffprobe")


def run(args: list[str], timeout: float = 1800) -> None:
    proc = subprocess.run(args, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=timeout)
    if proc.returncode != 0:
        tail = proc.stderr.decode(errors="replace").strip().splitlines()[-6:]
        raise MediaError(f"{args[0].rsplit('/', 1)[-1]} failed: " + " | ".join(tail))


def probe(path: str) -> dict:
    proc = subprocess.run(
        [ffprobe(), "-v", "error", "-print_format", "json", "-show_format", "-show_streams", path],
        capture_output=True,
        timeout=120,
    )
    if proc.returncode != 0:
        raise MediaError(f"ffprobe failed for {path}: {proc.stderr.decode(errors='replace')[-300:]}")
    return json.loads(proc.stdout)


def duration_ms(path: str) -> int:
    info = probe(path)
    d = info.get("format", {}).get("duration")
    if d is None:
        ds = [float(s["duration"]) for s in info.get("streams", []) if s.get("duration")]
        d = max(ds) if ds else 0
    return int(float(d) * 1000)


def video_size(path: str) -> tuple[int, int]:
    for s in probe(path).get("streams", []):
        if s.get("codec_type") == "video":
            return int(s["width"]), int(s["height"])
    raise MediaError(f"no video stream in {path}")


def has_audio(path: str) -> bool:
    return any(s.get("codec_type") == "audio" for s in probe(path).get("streams", []))


# ---------------------------------------------------------------- recordings
def transcode_for_seeking(src: str, dst: str) -> None:
    """MediaRecorder webm files have no index and variable frame rate: make a constant-25fps
    H.264 file with a keyframe every second so segment decoding is fast and exact."""
    run([
        ffmpeg(), "-y", "-v", "error", "-i", src, "-an",
        "-vf", f"fps={FPS},scale=trunc(iw/2)*2:trunc(ih/2)*2",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-g", str(FPS), "-pix_fmt", "yuv420p", dst,
    ])


def extract_audio(src: str, dst_wav: str) -> np.ndarray:
    run([ffmpeg(), "-y", "-v", "error", "-i", src, "-vn", "-ac", "1", "-ar", str(SAMPLE_RATE), "-c:a", "pcm_s16le", dst_wav])
    return read_wav(dst_wav)


def decode_frames(
    path: str,
    start_ms: int,
    duration_ms_: int,
    width: int,
    height: int,
    square_crop: bool = False,
) -> Iterator[bytes]:
    """Yield RGB frames (width x height) for [start, start+duration) at FPS."""
    vf = f"fps={FPS},"
    if square_crop:
        vf += "crop='min(iw,ih)':'min(iw,ih)',"
    vf += f"scale={width}:{height}:flags=bicubic"
    args = [
        ffmpeg(), "-v", "error", "-ss", f"{start_ms / 1000:.3f}", "-i", path,
        "-t", f"{duration_ms_ / 1000:.3f}", "-vf", vf, "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1",
    ]
    size = width * height * 3
    proc = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    assert proc.stdout is not None
    try:
        while True:
            buf = proc.stdout.read(size)
            if len(buf) < size:
                break
            yield buf
    finally:
        proc.stdout.close()
        proc.kill()
        proc.wait()


# ---------------------------------------------------------------- audio
def read_wav(path_or_bytes) -> np.ndarray:
    """Read a PCM16 WAV into mono int16 at SAMPLE_RATE (resampling linearly if needed)."""
    import io

    src = io.BytesIO(path_or_bytes) if isinstance(path_or_bytes, (bytes, bytearray)) else path_or_bytes
    with wave.open(src, "rb") as w:
        rate, ch, width = w.getframerate(), w.getnchannels(), w.getsampwidth()
        raw = w.readframes(w.getnframes())
    if width != 2:
        raise MediaError(f"expected 16-bit WAV, got {width * 8}-bit")
    data = np.frombuffer(raw, dtype=np.int16)
    if ch > 1:
        data = data.reshape(-1, ch).mean(axis=1).astype(np.int16)
    if rate != SAMPLE_RATE and len(data):
        n = int(len(data) * SAMPLE_RATE / rate)
        data = np.interp(np.linspace(0, len(data) - 1, n), np.arange(len(data)), data).astype(np.int16)
    return data


def write_wav(path: str, samples: np.ndarray) -> None:
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SAMPLE_RATE)
        w.writeframes(np.asarray(samples, dtype=np.int16).tobytes())


def fit_samples(samples: np.ndarray, n: int, lead: int = 0) -> np.ndarray:
    """Place `samples` after `lead` silent samples in an n-sample buffer (truncate or pad)."""
    out = np.zeros(n, dtype=np.int16)
    s = samples[: max(0, n - lead)]
    out[lead : lead + len(s)] = s
    return out


# ---------------------------------------------------------------- encoding
class Encoder:
    """Pipe raw RGB frames into ffmpeg; muxes a prepared WAV as the audio track."""

    def __init__(self, out_path: str, audio_wav: str):
        self.out_path = out_path
        self.proc = subprocess.Popen(
            [
                ffmpeg(), "-y", "-v", "error",
                "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{WIDTH}x{HEIGHT}", "-r", str(FPS), "-i", "pipe:0",
                "-i", audio_wav,
                "-map", "0:v", "-map", "1:a",
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p",
                "-c:a", "aac", "-b:a", "160k",
                "-movflags", "+faststart", "-shortest", out_path,
            ],
            stdin=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        self.frames = 0

    def write(self, frame: bytes) -> None:
        assert self.proc.stdin is not None
        try:
            self.proc.stdin.write(frame)
        except BrokenPipeError as e:
            raise MediaError("encoder exited early: " + self._stderr()) from e
        self.frames += 1

    def _stderr(self) -> str:
        err = self.proc.stderr.read().decode(errors="replace") if self.proc.stderr else ""
        return " | ".join(err.strip().splitlines()[-6:])

    def close(self) -> None:
        assert self.proc.stdin is not None
        self.proc.stdin.close()
        code = self.proc.wait(timeout=1800)
        if code != 0:
            raise MediaError("ffmpeg encode failed: " + self._stderr())

    def abort(self) -> None:
        try:
            self.proc.kill()
        finally:
            self.proc.wait()


def frames_to_gif(frames_dir: str, out_path: str, fps: int = 12) -> None:
    run([
        ffmpeg(), "-y", "-v", "error", "-framerate", str(fps), "-i", f"{frames_dir}/%04d.png",
        "-vf", "split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4",
        "-loop", "0", out_path,
    ])


def clip_to_gif(src: str, start_ms: int, dur_ms: int, out_path: str, width: int = 800, fps: int = 12) -> None:
    run([
        ffmpeg(), "-y", "-v", "error", "-ss", f"{start_ms / 1000:.3f}", "-i", src, "-t", f"{dur_ms / 1000:.3f}",
        "-vf", f"fps={fps},scale={width}:-2:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4",
        "-loop", "0", out_path,
    ])
