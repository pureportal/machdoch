from fractions import Fraction
from pathlib import Path
import tempfile
import unittest
from unittest import mock

import imageio_ffmpeg
import numpy as np
import torch
from torch import nn

import media_kiwi_edit
from media_kiwi_edit import GuidedPatchEmbedding, edit_video, evenly_spaced, noise_levels, output_size, read_frames
from media_video_composition import DecodedStream
from media_video_io import encode_frames


class VideoSamplingTests(unittest.TestCase):
    def test_keeps_short_videos_and_spans_long_ones(self):
        self.assertEqual(evenly_spaced(5, 81), [0, 1, 2, 3, 4])
        indices = evenly_spaced(300, 81)
        self.assertEqual((len(indices), indices[0], indices[-1]), (81, 0, 299))
        self.assertEqual(indices, sorted(set(indices)))

    def test_output_size_follows_the_model_grid_without_enlarging(self):
        self.assertEqual(output_size(1280, 720), (1248, 704))
        self.assertEqual(output_size(832, 480), (832, 480))
        for width, height in ((1920, 1080), (1080, 1920), (3840, 2160), (640, 360)):
            with self.subTest(width=width, height=height):
                columns, rows = output_size(width, height)
                self.assertEqual((columns % 32, rows % 32), (0, 0))
                self.assertLessEqual(columns * rows, 1280 * 704)
                self.assertLessEqual(columns, width)
                self.assertLessEqual(rows, height)

    def test_reads_only_the_selected_frames(self):
        ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
        video = DecodedStream("video", Fraction(1, 10), 64, 48, 3, 0, 3)
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "input.webm"
            encode_frames(
                ffmpeg, source, (np.full((48, 64, 3), value, np.uint8) for value in (10, 90, 200)), 10,
                ["-c:v", "libvpx-vp9", "-crf", "10", "-b:v", "0", "-pix_fmt", "yuv420p"], alpha=False,
            )
            frames = read_frames(ffmpeg, source, video, [0, 2], (32, 32))
        self.assertEqual([frame.size for frame in frames], [(32, 32), (32, 32)])
        for frame, value in zip(frames, (10, 200)):
            self.assertAlmostEqual(np.asarray(frame).mean(), value, delta=3)


class DenoisingTests(unittest.TestCase):
    def test_noise_levels_fall_from_full_noise_to_a_clean_video(self):
        levels = noise_levels(50)
        self.assertEqual(len(levels), 51)
        self.assertAlmostEqual(levels[0].item(), 1.0)
        self.assertEqual(levels[-1].item(), 0.0)
        self.assertTrue(torch.all(levels[:-1] > levels[1:]))

    def test_source_fades_with_the_noise_and_the_reference_follows_the_video(self):
        source = torch.full((1, 2, 3, 2, 2), 4.0)
        reference = torch.full((1, 2, 1, 2, 2), 7.0)
        latents = torch.ones(1, 2, 4, 2, 2)
        embedding = GuidedPatchEmbedding(nn.Identity(), source, reference)
        embedding.sigma = 0.5
        embedded = embedding(latents)
        self.assertEqual(embedded.shape, (1, 2, 4, 2, 2))
        self.assertTrue(torch.all(embedded[:, :, :3] == 3.0))
        self.assertTrue(torch.all(embedded[:, :, 3:] == 7.0))


class EditVideoBoundaryTests(unittest.TestCase):
    def request(self, directory: str, **changes):
        source = Path(directory) / "input.webm"
        source.write_bytes(b"\x1a\x45\xdf\xa3video")
        model = Path(directory) / "model"
        model.mkdir(exist_ok=True)
        return {
            "inputPath": str(source), "modelPath": str(model), "outputDirectory": str(Path(directory) / "output"),
            "prompt": "Make it snow.", "numInferenceSteps": 50, "seed": 7, **changes,
        }

    def test_rejects_missing_instructions_and_invalid_settings(self):
        with tempfile.TemporaryDirectory() as directory:
            for changes, message in (
                ({"prompt": "  "}, "Describe the change"),
                ({"numInferenceSteps": 2}, "numInferenceSteps"),
                ({"seed": -1}, "seed"),
            ):
                with self.subTest(changes=changes), self.assertRaisesRegex(ValueError, message):
                    edit_video(self.request(directory, **changes), mock.Mock())

    def test_rejects_unsupported_videos_before_loading_the_model(self):
        long = DecodedStream("video", Fraction(1, 20), 640, 480, 240, 0, 240)
        uneven = DecodedStream("video", Fraction(1, 20), 640, 480, 100, 0, 120, False)
        clear = DecodedStream("video", Fraction(1, 20), 640, 480, 100, 0, 100)
        with tempfile.TemporaryDirectory() as directory:
            for stream, alpha, message in (
                (long, False, "Trim the video"), (uneven, False, "constant frame rate"), (clear, True, "background"),
            ):
                with (
                    self.subTest(message=message),
                    mock.patch.object(media_kiwi_edit, "_decode", return_value={"video": stream}),
                    mock.patch.object(media_kiwi_edit, "_has_alpha", return_value=alpha),
                    mock.patch.object(media_kiwi_edit, "edit_context") as context,
                    self.assertRaisesRegex(ValueError, message),
                ):
                    edit_video(self.request(directory), mock.Mock())
                context.assert_not_called()


if __name__ == "__main__":
    unittest.main()
