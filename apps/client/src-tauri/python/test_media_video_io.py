from __future__ import annotations

from pathlib import Path
import subprocess
import tempfile
import unittest

import imageio_ffmpeg
import numpy as np

from media_video_composition import video_sequence
from media_video_io import decode_frames, encode_frames

COLORS = np.array([(200, 40, 40), (40, 180, 60), (40, 60, 200), (224, 172, 140), (20, 20, 20), (250, 250, 250)], np.uint8)
WIDTH, HEIGHT = 32 * len(COLORS), 64
FRAME = np.repeat(np.repeat(COLORS[None], 32, axis=1), HEIGHT, axis=0)
VP9 = ["-c:v", "libvpx-vp9", "-b:v", "0", "-cpu-used", "4"]


class VideoColorTests(unittest.TestCase):
    def setUp(self):
        self.ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)

    def description(self, path: Path) -> str:
        report = subprocess.run([self.ffmpeg, "-hide_banner", "-i", str(path)], capture_output=True, text=True).stderr
        return next(line for line in report.splitlines() if "Video:" in line)

    def assert_colors(self, path: Path, alpha: bool = False):
        frames = list(decode_frames(self.ffmpeg, path, WIDTH, HEIGHT, alpha=alpha))
        self.assertTrue(frames)
        measured = frames[0][HEIGHT // 2, 16::32, :3].astype(int)
        np.testing.assert_allclose(measured, COLORS, atol=4)

    def test_every_output_format_states_its_colors_and_keeps_them(self):
        transparent = np.dstack((FRAME, np.full((HEIGHT, WIDTH), 255, np.uint8)))
        for name, arguments, alpha, expected in (
            ("standard", ["-crf", "10", "-pix_fmt", "yuv420p"], False, "yuv420p(tv, bt709"),
            ("lossless", ["-pix_fmt", "yuv444p", "-color_range", "pc", "-lossless", "1"], False, "yuv444p(pc, bt709"),
            ("transparent", ["-crf", "10", "-pix_fmt", "yuva420p", "-auto-alt-ref", "0"], True, "yuv420p(tv, bt709"),
        ):
            with self.subTest(name):
                path = self.root / f"{name}.webm"
                encode_frames(
                    self.ffmpeg, path, [transparent if alpha else FRAME] * 2, 12, [*VP9, *arguments], alpha=alpha,
                )
                self.assertIn(expected, self.description(path))
                self.assert_colors(path, alpha)

    def test_joined_scenes_share_one_color_description(self):
        untagged, tagged = self.root / "untagged.webm", self.root / "tagged.webm"
        subprocess.run(
            [
                self.ffmpeg, "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{WIDTH}x{HEIGHT}",
                "-r", "12", "-i", "pipe:0", *VP9, "-crf", "10", "-pix_fmt", "yuv420p", str(untagged),
            ],
            input=FRAME.tobytes() * 12, check=True,
        )
        encode_frames(self.ffmpeg, tagged, [FRAME] * 12, 12, [*VP9, "-crf", "10", "-pix_fmt", "yuv420p"], alpha=False)
        output = self.root / "joined"
        video_sequence(
            {"inputs": [{"path": str(untagged)}, {"path": str(tagged)}], "outputDirectory": str(output)}, lambda *_: None,
        )
        joined = output / "output.webm"
        self.assertIn("bt709", self.description(joined))
        frames = list(decode_frames(self.ffmpeg, joined, WIDTH, HEIGHT))
        for frame in (frames[0], frames[-1]):
            np.testing.assert_allclose(frame[HEIGHT // 2, 16::32].astype(int), COLORS, atol=4)

    def test_a_damaged_video_is_reported(self):
        path = self.root / "damaged.webm"
        path.write_bytes(b"\x1a\x45\xdf\xa3 not a video")
        with self.assertRaisesRegex(ValueError, "Video decoding failed"):
            list(decode_frames(self.ffmpeg, path, WIDTH, HEIGHT))


if __name__ == "__main__":
    unittest.main()
