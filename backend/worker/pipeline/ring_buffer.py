from __future__ import annotations

import subprocess
from collections import deque
from pathlib import Path
from typing import List, Optional

import cv2
import numpy as np


class CircularFrameBuffer:
    """
    Memory-efficient circular buffer storing recent video frames as JPEG bytes.
    On event trigger, dumps pre-event frames and records event + post-event frames
    into an H.264 MP4 (+faststart) clip via ffmpeg.
    """

    def __init__(self, fps: float, pre_seconds: float = 2.5, post_seconds: float = 2.5, jpeg_quality: int = 85):
        self.fps = max(1.0, float(fps))
        self.pre_seconds = max(0.5, float(pre_seconds))
        self.post_seconds = max(0.5, float(post_seconds))
        self.max_pre_frames = max(5, int(round(self.fps * self.pre_seconds)))
        self.max_post_frames = max(5, int(round(self.fps * self.post_seconds)))
        self.jpeg_quality = jpeg_quality
        self._buf: deque[bytes] = deque(maxlen=self.max_pre_frames)

    def push(self, frame_bgr: np.ndarray) -> bytes:
        ok, enc = cv2.imencode(".jpg", frame_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), self.jpeg_quality])
        data = enc.tobytes() if ok else b""
        if data:
            self._buf.append(data)
        return data

    def snapshot(self) -> List[bytes]:
        return list(self._buf)


def encode_jpegs_to_mp4(jpeg_frames: List[bytes], output_path: Path, fps: float = 15.0) -> Optional[Path]:
    """Encode a list of JPEG frames into a browser-compatible H.264 MP4 with +faststart."""
    if not jpeg_frames:
        return None
    output_path.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "ffmpeg",
        "-y",
        "-loglevel",
        "error",
        "-f",
        "image2pipe",
        "-vcodec",
        "mjpeg",
        "-r",
        f"{max(1.0, fps):.3f}",
        "-i",
        "-",
        "-vf",
        "scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p",
        "-c:v",
        "libx264",
        "-profile:v",
        "main",
        "-level",
        "4.0",
        "-preset",
        "fast",
        "-crf",
        "23",
        "-pix_fmt",
        "yuv420p",
        "-color_range",
        "tv",
        "-movflags",
        "+faststart",
        str(output_path),
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
    assert proc.stdin is not None
    try:
        for raw in jpeg_frames:
            proc.stdin.write(raw)
        proc.stdin.close()
    except BrokenPipeError:
        pass
    stderr = proc.stderr.read().decode("utf-8", errors="ignore") if proc.stderr else ""
    rc = proc.wait()
    if rc != 0 or not output_path.exists():
        raise RuntimeError(f"ffmpeg failed (rc={rc}): {stderr}")
    return output_path
