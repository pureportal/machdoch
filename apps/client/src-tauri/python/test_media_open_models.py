from __future__ import annotations

from contextlib import nullcontext
import json
from pathlib import Path
import subprocess
import tempfile
from types import SimpleNamespace
import unittest
from unittest import mock

import imageio_ffmpeg
import numpy as np
from PIL import Image

import media_diffusers_worker as worker
import media_open_models as models
import media_open_video as video


class OpenMediaModelTests(unittest.TestCase):
    def test_full_flux2_dev_uses_its_local_encoder_and_quantized_loader(self):
        with tempfile.TemporaryDirectory() as directory:
            index = {"_class_name": "Flux2Pipeline", "machdoch_quantization": {"transformer": {"format": "gguf", "file": "transformer/model.gguf"}}}
            Path(directory, "model_index.json").write_text(json.dumps(index), encoding="utf-8")
            runtime = SimpleNamespace()
            pipeline = object()
            with mock.patch("media_flux2.load_pipeline", return_value=pipeline) as load:
                result = models.load_pipeline(runtime, {"architecture": "flux-2-dev", "path": directory, "packageKind": "diffusers-directory"}, "bf16")
            self.assertIs(result, pipeline)
            load.assert_called_once_with(runtime, Path(directory), index, "bf16")

    def test_flux_loads_transformer_and_t5_with_nf4(self):
        for architecture in ("flux-1-dev", "flux-1-schnell"):
            with self.subTest(architecture=architecture), tempfile.TemporaryDirectory() as directory:
                Path(directory, "model_index.json").write_text(json.dumps({"_class_name": "FluxPipeline"}), encoding="utf-8")
                configuration = object()
                factory = mock.Mock(return_value=configuration)
                loader = mock.Mock(return_value=SimpleNamespace())
                diffusers = SimpleNamespace(FluxPipeline=SimpleNamespace(from_pretrained=loader))
                with mock.patch.dict("sys.modules", {"diffusers.quantizers": SimpleNamespace(PipelineQuantizationConfig=factory)}):
                    model = {"architecture": architecture, "path": directory, "packageKind": "diffusers-directory"}
                    models.load_pipeline(diffusers, model, "bf16")
                    self.assertIs(loader.call_args.kwargs["quantization_config"], configuration)
                    factory.assert_called_once_with(quant_backend="bitsandbytes_4bit", quant_kwargs={"load_in_4bit": True, "bnb_4bit_quant_type": "nf4", "bnb_4bit_compute_dtype": "bf16"}, components_to_quantize=["transformer", "text_encoder_2"])
                    models.load_pipeline(diffusers, model, "bf16", quantize=False)
                    factory.assert_called_once()
                    self.assertNotIn("quantization_config", loader.call_args.kwargs)

    def test_ideogram_auto_preserves_the_published_guidance_schedule(self):
        for sampling in ({}, {"numInferenceSteps": 48}, {"numInferenceSteps": None, "guidanceScale": None}):
            with self.subTest(sampling=sampling):
                arguments = models.image_arguments("ideogram-4", sampling, [], "")
                self.assertNotIn("guidance_scale", arguments)
                self.assertNotIn("guidance_schedule", arguments)

    def test_ideogram_manual_sampling_uses_a_valid_constant_guidance(self):
        for sampling, guidance in [({"guidanceScale": 5}, 5), ({"numInferenceSteps": 20}, 7), ({"guidanceScale": 0, "numInferenceSteps": 48}, 0)]:
            with self.subTest(sampling=sampling):
                arguments = models.image_arguments("ideogram-4", sampling, [], "")
                self.assertEqual(arguments["guidance_scale"], guidance)
                self.assertIsNone(arguments["guidance_schedule"])

    def test_unavailable_native_hunyuan_runtime_is_not_advertised(self):
        versions = {name.lower(): None for name in worker.REQUIRED_PACKAGES}
        with mock.patch.object(worker, "_package_versions", return_value=versions), mock.patch.object(worker.importlib.util, "find_spec", return_value=None):
            result = worker.probe()
        self.assertNotIn("hunyuan-image-3", result["architectures"])
        self.assertIn("qwen-image-2.1-turbo", result["architectures"])
        self.assertEqual(len(result["architectures"]), len(set(result["architectures"])))

    def test_guidance_distilled_models_reject_unused_negative_prompt(self):
        for architecture in ("qwen-image-2.1-turbo", "flux-2-dev"):
            with self.subTest(architecture=architecture), self.assertRaisesRegex(ValueError, "negative prompt"):
                models.image_arguments(architecture, {}, [], "blur")

    def test_catalog_model_ids_and_architectures_are_unique(self):
        profiles = json.loads(Path(__file__).with_name("open_media_models.json").read_text(encoding="utf-8"))
        for field in ("id", "architecture"):
            values = [profile[field] for profile in profiles]
            self.assertEqual(len(values), len(set(values)), field)

    def test_qwen_edit_preserves_multiple_references_and_true_cfg(self):
        images = [object(), object(), object()]
        arguments = models.image_arguments("qwen-image-edit-2511", {}, images, "")
        self.assertEqual(arguments["image"], images)
        self.assertEqual(arguments["true_cfg_scale"], 4)
        self.assertEqual(arguments["negative_prompt"], " ")
        with self.assertRaisesRegex(ValueError, "reference image"):
            models.image_arguments("qwen-image-edit-2511", {}, [], "")
        with self.assertRaisesRegex(ValueError, "at most 3"):
            models.image_arguments("qwen-image-edit-2511", {}, images + [object()], "")

    def test_raw_krea_accepts_sampling_and_rejects_reference_images(self):
        models.validate_sampling("krea-2-raw", 28, 4.5)
        with self.assertRaisesRegex(ValueError, "does not accept"):
            models.image_arguments("krea-2-raw", {}, [object()], "")

    def test_distilled_and_base_flux_use_distinct_offline_load_options(self):
        for architecture, distilled in [("flux-2-klein-base-4b", False), ("flux-2-klein-9b", True)]:
            with self.subTest(architecture=architecture), tempfile.TemporaryDirectory() as directory:
                Path(directory, "model_index.json").write_text(json.dumps({"_class_name": "Flux2KleinPipeline"}), encoding="utf-8")
                loader = mock.Mock(return_value=SimpleNamespace())
                diffusers = SimpleNamespace(Flux2KleinPipeline=SimpleNamespace(from_pretrained=loader))
                models.load_pipeline(diffusers, {"architecture": architecture, "path": directory, "packageKind": "diffusers-directory"}, "bf16")
                self.assertEqual(loader.call_args.kwargs, {"dtype": "bf16", "local_files_only": True, "use_safetensors": True, "trust_remote_code": False, "is_distilled": distilled})

    def test_original_qwen_variants_inject_the_declared_quantized_transformer(self):
        transformer = object()
        for architecture in ("qwen-image", "qwen-image-2512"):
            with self.subTest(architecture=architecture), tempfile.TemporaryDirectory() as directory:
                index = {"_class_name": "QwenImagePipeline", "machdoch_quantization": {"transformer": {"format": "gguf", "file": "transformer/model.gguf"}}}
                Path(directory, "model_index.json").write_text(json.dumps(index), encoding="utf-8")
                loader = mock.Mock(return_value=SimpleNamespace())
                diffusers = SimpleNamespace(QwenImagePipeline=SimpleNamespace(from_pretrained=loader))
                encoder = object()
                with mock.patch("media_qwen_quantization.transformer_arguments", return_value={"transformer": transformer}) as quantized, mock.patch("media_qwen_quantization.load_text_encoder", return_value=encoder) as load_encoder:
                    models.load_pipeline(diffusers, {"architecture": architecture, "path": directory, "packageKind": "diffusers-directory"}, "bf16")
                quantized.assert_called_once_with(diffusers, Path(directory), index, "bf16")
                load_encoder.assert_called_once_with(Path(directory), "bf16")
                self.assertIs(loader.call_args.kwargs["transformer"], transformer)
                self.assertIs(loader.call_args.kwargs["text_encoder"], encoder)
                self.assertNotIn("quantization_config", loader.call_args.kwargs)

    def test_wrong_pipeline_folder_is_rejected_before_loading(self):
        with tempfile.TemporaryDirectory() as directory:
            Path(directory, "model_index.json").write_text('{"_class_name":"WanPipeline"}', encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "does not match"):
                models.load_pipeline(SimpleNamespace(), {"architecture": "z-image-turbo", "path": directory, "packageKind": "diffusers-directory"}, "bf16")

    def test_cogvideo_preserves_fp32_vae_and_original_2b_encoder_precision(self):
        torch = SimpleNamespace(float32="fp32", float16="fp16")
        for architecture in ("cogvideox-2b", "cogvideox-1.5-5b", "cogvideox-1.5-5b-i2v"):
            with self.subTest(architecture=architecture), tempfile.TemporaryDirectory() as directory:
                profile = models.PROFILES[architecture]
                Path(directory, "model_index.json").write_text(json.dumps({"_class_name": profile["pipeline"]}), encoding="utf-8")
                loader = mock.Mock(return_value=SimpleNamespace())
                diffusers = SimpleNamespace(**{profile["pipeline"]: SimpleNamespace(from_pretrained=loader)})
                with mock.patch.dict("sys.modules", {"torch": torch}):
                    models.load_pipeline(diffusers, {"architecture": architecture, "path": directory, "packageKind": "diffusers-directory"}, "bf16")
                self.assertEqual(loader.call_args.kwargs["dtype"], {
                    "transformer": "bf16", "text_encoder": "fp16" if architecture == "cogvideox-2b" else "bf16",
                    "vae": "fp32", "default": "bf16",
                })

    def test_sana_keeps_frozen_encoders_in_fp32_and_matches_training_prompt_encoding(self):
        with tempfile.TemporaryDirectory() as directory:
            Path(directory, "model_index.json").write_text('{"_class_name":"SanaPipeline"}', encoding="utf-8")
            loader = mock.Mock(return_value=SimpleNamespace())
            diffusers = SimpleNamespace(SanaPipeline=SimpleNamespace(from_pretrained=loader))
            with mock.patch.dict("sys.modules", {"torch": SimpleNamespace(float32="fp32", cuda=SimpleNamespace(is_available=lambda: False))}):
                models.load_pipeline(diffusers, {"architecture": "sana", "path": directory, "packageKind": "diffusers-directory"}, "fp16")
            self.assertEqual(loader.call_args.kwargs["dtype"], {
                "transformer": "fp16", "text_encoder": "fp32", "vae": "fp32", "default": "fp16",
            })
        arguments = models.image_arguments("sana", {}, [], "")
        self.assertIsNone(arguments["complex_human_instruction"])
        self.assertFalse(arguments["use_resolution_binning"])

    def test_sana_uses_supported_bf16_for_frozen_encoder(self):
        for supported in (True, False):
            with self.subTest(supported=supported), tempfile.TemporaryDirectory() as directory:
                Path(directory, "model_index.json").write_text('{"_class_name":"SanaPipeline"}', encoding="utf-8")
                loader = mock.Mock(return_value=SimpleNamespace())
                diffusers = SimpleNamespace(SanaPipeline=SimpleNamespace(from_pretrained=loader))
                cuda = SimpleNamespace(is_available=lambda: True, is_bf16_supported=lambda: supported)
                torch = SimpleNamespace(float32="fp32", bfloat16="bf16", cuda=cuda)
                with mock.patch.dict("sys.modules", {"torch": torch}):
                    models.load_pipeline(diffusers, {"architecture": "sana", "path": directory, "packageKind": "diffusers-directory"}, "fp16")
                self.assertEqual(loader.call_args.kwargs["dtype"]["text_encoder"], "bf16" if supported else "fp32")

    def test_resident_transformer_is_loaded_straight_onto_the_device(self):
        with tempfile.TemporaryDirectory() as directory:
            Path(directory, "model_index.json").write_text(json.dumps({
                "_class_name": "ZImagePipeline", "transformer": ["diffusers", "ZImageTransformer2DModel"],
            }), encoding="utf-8")
            transformer = object()
            transformer_loader = mock.Mock(return_value=transformer)
            loader = mock.Mock(return_value=SimpleNamespace())
            diffusers = SimpleNamespace(ZImagePipeline=SimpleNamespace(from_pretrained=loader),
                                        ZImageTransformer2DModel=SimpleNamespace(from_pretrained=transformer_loader))
            model = {"architecture": "z-image-turbo", "path": directory, "packageKind": "diffusers-directory"}
            models.load_pipeline(diffusers, model, "bf16", transformer_device="cuda")
            self.assertIs(loader.call_args.kwargs["transformer"], transformer)
            self.assertEqual(transformer_loader.call_args.args, (str(Path(directory, "transformer")),))
            self.assertEqual(transformer_loader.call_args.kwargs["device_map"], "cuda")
            self.assertEqual(transformer_loader.call_args.kwargs["torch_dtype"], "bf16")
            models.load_pipeline(diffusers, model, "bf16")
            self.assertNotIn("transformer", loader.call_args.kwargs)

    def test_wan_decodes_in_bf16_when_the_gpu_supports_it(self):
        for supported in (True, False):
            with self.subTest(supported=supported), tempfile.TemporaryDirectory() as directory:
                Path(directory, "model_index.json").write_text('{"_class_name":"WanPipeline"}', encoding="utf-8")
                loader = mock.Mock(return_value=SimpleNamespace())
                diffusers = SimpleNamespace(WanPipeline=SimpleNamespace(from_pretrained=loader))
                cuda = SimpleNamespace(is_available=lambda: True, is_bf16_supported=lambda: supported)
                torch = SimpleNamespace(float32="fp32", bfloat16="bf16", cuda=cuda)
                with mock.patch.dict("sys.modules", {"torch": torch}):
                    models.load_pipeline(diffusers, {"architecture": "wan-2.1-t2v-1.3b", "path": directory, "packageKind": "diffusers-directory"}, "fp16")
                self.assertEqual(loader.call_args.kwargs["dtype"], {
                    "transformer": "fp16", "transformer_2": "fp16", "text_encoder": "fp16",
                    "vae": "bf16" if supported else "fp32", "default": "fp16",
                })

    def test_audio_uses_the_current_gpt2_generation_component_without_changing_weights(self):
        with tempfile.TemporaryDirectory() as directory:
            Path(directory, "model_index.json").write_text('{"_class_name":"AudioLDM2Pipeline"}', encoding="utf-8")
            language_model = mock.Mock()
            constructor = mock.Mock(return_value=language_model)
            loader = mock.Mock(return_value=SimpleNamespace())
            diffusers = SimpleNamespace(AudioLDM2Pipeline=SimpleNamespace(from_pretrained=loader))
            with mock.patch.dict("sys.modules", {"transformers": SimpleNamespace(GPT2LMHeadModel=SimpleNamespace(from_pretrained=constructor))}):
                models.load_pipeline(diffusers, {"architecture": "audioldm-2", "path": directory, "packageKind": "diffusers-directory"}, "fp16")
            self.assertEqual(constructor.call_args.args, (str(Path(directory) / "language_model"),))
            self.assertTrue(constructor.call_args.kwargs["local_files_only"])
            self.assertIs(loader.call_args.kwargs["language_model"], language_model)

    def test_fixed_sampling_is_enforced_and_base_sampling_is_adjustable(self):
        models.validate_sampling("flux-2-klein-base-4b", 35, 3.5)
        models.validate_sampling("z-image-turbo", 9, 0)
        with self.assertRaisesRegex(ValueError, "9 sampling"):
            models.validate_sampling("z-image-turbo", 4, 0)
        with self.assertRaisesRegex(ValueError, "guidance"):
            models.validate_sampling("flux-2-klein-9b", 4, 4)

    def test_video_modes_do_not_create_synthetic_image_conditions(self):
        profile = models.PROFILES["wan-2.2-t2v-a14b"]
        request = {"numFrames": 5, "numInferenceSteps": 40, "guidanceScale": 4, "prompt": "A bird flies", "fps": 16}
        arguments = models.video_arguments(profile, request, None, None, 512, 288, "generator")
        self.assertNotIn("image", arguments)
        self.assertNotIn("last_image", arguments)
        self.assertEqual(arguments["prompt"], request["prompt"])
        with self.assertRaisesRegex(ValueError, "from a prompt"):
            models.video_arguments(profile, request, object(), None, 512, 288, "generator")

    def test_wan_i2v_preserves_both_endpoints(self):
        profile = models.PROFILES["wan-2.2-i2v-a14b"]
        first, last = object(), object()
        request = {"numFrames": 5, "numInferenceSteps": 40, "guidanceScale": 3.5, "prompt": "A bird flies", "fps": 16}
        arguments = models.video_arguments(profile, request, first, last, 512, 288, None)
        self.assertIs(arguments["image"], first)
        self.assertIs(arguments["last_image"], last)
        with self.assertRaisesRegex(ValueError, "reference image"):
            models.video_arguments(profile, request, None, None, 512, 288, None)

    def test_video_frame_contracts_and_spatial_dimensions(self):
        self.assertEqual(worker._video_dimensions("16:9", "quality-768", "ltx-2.5"), (768, 448))
        self.assertEqual(worker._video_dimensions("16:9", "quality-768", "wan-2.2-t2v-a14b"), (768, 432))
        profile = models.PROFILES["helios"]
        with self.assertRaisesRegex(ValueError, "frames"):
            models.video_arguments(profile, {"numFrames": 17}, None, None, 512, 288, None)

    def test_svd_does_not_send_prompt_arguments(self):
        profile = models.PROFILES["stable-video-diffusion"]
        arguments = models.video_arguments(profile, {"numFrames": 25, "numInferenceSteps": 25, "guidanceScale": 3, "fps": 7}, object(), None, 512, 288, None)
        self.assertNotIn("prompt", arguments)
        self.assertNotIn("negative_prompt", arguments)
        self.assertEqual(arguments["max_guidance_scale"], 3)

    def test_single_image_pipelines_reject_a_distinct_closing_image(self):
        for architecture in ("stable-video-diffusion", "cogvideox-1.5-5b-i2v"):
            profile = models.PROFILES[architecture]
            request = {"numFrames": profile["video"]["minimum"], "numInferenceSteps": profile["steps"], "guidanceScale": profile["guidance"], "fps": profile["video"]["fps"], "prompt": "A bird flies"}
            with self.subTest(architecture=architecture), self.assertRaisesRegex(ValueError, "one opening image"):
                models.video_arguments(profile, request, object(), object(), 512, 288, None)

    def test_distilled_ltx_disables_all_guidance_branches(self):
        profile = models.PROFILES["ltx-2.5"]
        sigmas = [1.0, 0.0]
        modules = {"diffusers.pipelines.ltx2.utils": SimpleNamespace(DISTILLED_SIGMA_VALUES=sigmas)}
        request = {"numFrames": 9, "numInferenceSteps": 8, "guidanceScale": 1, "fps": 24, "prompt": "A bird flies"}
        with mock.patch.dict("sys.modules", modules):
            arguments = models.video_arguments(profile, request, None, None, 512, 288, None)
        self.assertIs(arguments["sigmas"], sigmas)
        for name in ("guidance_scale", "audio_guidance_scale", "modality_scale", "audio_modality_scale"):
            self.assertEqual(arguments[name], 1.0)
        for name in ("stg_scale", "audio_stg_scale", "guidance_rescale", "audio_guidance_rescale"):
            self.assertEqual(arguments[name], 0.0)

    def test_prompt_only_video_orchestration_publishes_no_source_digests(self):
        pipeline = mock.Mock()
        pipeline.vae_scale_factor_spatial = 8
        pipeline.vae.tile_sample_min_height = 240
        pipeline.vae.tile_sample_min_width = 360
        pipeline.return_value = SimpleNamespace(frames=[[Image.new("RGB", (512, 288)) for _ in range(5)]])
        torch = SimpleNamespace(Generator=mock.Mock(return_value=SimpleNamespace(manual_seed=lambda seed: seed)), inference_mode=nullcontext)
        runtime = SimpleNamespace(SCHEMA_VERSION=1, WORKER_VERSION="test", WorkerError=ValueError,
            _required_text=lambda data, key, maximum: data[key], _video_dimensions=worker._video_dimensions,
            _runtime=lambda: (torch, SimpleNamespace()), _device=lambda _: ("cpu", "CPU", None),
            _configure_video_conv3d_backend=lambda *_: "cpu", _start_video_memory_observation=lambda *_: None,
            _pipeline_dtype=lambda *_: "fp32", _fresh_output_directory=lambda path: Path(path),
            _progress=mock.Mock(), _enable_sampling_progress=mock.Mock(),
            _finish_video_memory_observation=lambda *_: None, _package_versions=lambda: {},
            RESIDENT_TRANSFORMER_ARCHITECTURES=worker.RESIDENT_TRANSFORMER_ARCHITECTURES)
        with tempfile.TemporaryDirectory() as directory:
            runtime._encode_video_webm = mock.Mock(return_value=(Path(directory, "video.webm"), {"durationSeconds": 0.3125}, None))
            request = {"schemaVersion": 1, "model": {"architecture": "wan-2.2-t2v-a14b", "revision": "revision", "digest": "digest"}, "prompt": "A bird flies", "numFrames": 5, "numInferenceSteps": 40, "guidanceScale": 4, "fps": 16, "seed": 1, "loopMode": "none", "aspectRatio": "16:9", "resolution": "preview-512", "outputDirectory": directory, "matteQuality": "production", "encodingQuality": "lossless"}
            with mock.patch.object(video.media_lora_state, "freeze_pipeline"), mock.patch.object(models, "load_pipeline", return_value=pipeline):
                result = video.generate(request, runtime)
            self.assertEqual(result["conditioningMode"], "native-text-to-video")
            self.assertNotIn("image", pipeline.call_args.kwargs)
            self.assertEqual(result["output"]["fileName"], "video.webm")
            runtime._enable_sampling_progress.assert_called_once_with(pipeline)
            request.update(model={"architecture": "cogvideox-2b", "revision": "revision", "digest": "digest"}, numFrames=9, numInferenceSteps=20, guidanceScale=6, addons=[{"addonId": "liquid-art", "kind": "lora"}])
            pipeline.return_value = SimpleNamespace(frames=[[object()] * 9])
            runtime._load_swappable_video_addons = mock.Mock(return_value=([{"addonId": "liquid-art", "kind": "lora", "modelStrength": 0.15}], []))
            runtime._device = lambda _: ("cuda", "GPU", 16 * 1024**3)
            torch.float16 = "fp16"
            torch.cuda = SimpleNamespace(empty_cache=mock.Mock())
            with mock.patch.object(video.media_lora_state, "freeze_pipeline"), mock.patch.object(models, "load_pipeline", return_value=pipeline) as load:
                result = video.generate(request, runtime)
            self.assertEqual(load.call_args.args[2], "fp16")
            self.assertEqual(result["performance"]["inferenceDtype"], "fp16")
            runtime._load_swappable_video_addons.assert_called_once_with(pipeline.transformer, request["addons"])
            self.assertEqual(result["addons"], [{"addonId": "liquid-art", "kind": "lora", "modelStrength": 0.15}])
            request["model"]["architecture"] = "wan-2.2-t2v-a14b"
            with self.assertRaisesRegex(ValueError, "does not support these add-ons"):
                video.generate(request, runtime)

    def test_wan_keeps_a_fitting_transformer_resident_and_streams_the_text_encoder(self):
        profile = models.PROFILES["wan-2.1-t2v-1.3b"]
        torch = SimpleNamespace(cuda=SimpleNamespace(current_device=lambda: 0,
                                                     get_device_properties=lambda _: SimpleNamespace(total_memory=16 * 1024**3)))
        for memory_profile, fits, resident in ((None, True, True), (None, False, False), ("maximum-speed", True, False)):
            with self.subTest(memory_profile=memory_profile, fits=fits):
                pipeline = mock.Mock()
                runtime = SimpleNamespace(RESIDENT_TRANSFORMER_ARCHITECTURES=worker.RESIDENT_TRANSFORMER_ARCHITECTURES,
                                          _transformer_fits_on_device=mock.Mock(return_value=fits),
                                          _configure_resident_transformer=mock.Mock(), _load_swappable_video_addons=mock.Mock(return_value=([], [])))
                with mock.patch.object(video.media_lora_state, "freeze_pipeline"), mock.patch.object(models, "load_pipeline", return_value=pipeline) as load:
                    video._prepare_pipeline({"memoryProfile": memory_profile}, profile, {}, {"path": "model"}, "fp16",
                                            "cuda", SimpleNamespace(), torch, runtime)
                self.assertEqual(load.call_args.kwargs["transformer_device"], "cuda" if resident else None)
                self.assertEqual(runtime._configure_resident_transformer.called, resident)
                self.assertEqual(pipeline.enable_model_cpu_offload.called, not resident and memory_profile is None)

    def test_video_vae_tiling_is_enabled_only_where_the_vae_implements_it(self):
        from diffusers import AutoencoderKLTemporalDecoder, AutoencoderKLWan

        for architecture, vae, tiled in (
            ("stable-video-diffusion", AutoencoderKLTemporalDecoder(block_out_channels=(32,), down_block_types=("DownEncoderBlock2D",),
                                                                   layers_per_block=1, latent_channels=4), False),
            ("wan-2.1-t2v-1.3b", AutoencoderKLWan(base_dim=8, z_dim=4, dim_mult=[1], num_res_blocks=1, temperal_downsample=[]), True),
        ):
            with self.subTest(architecture=architecture):
                pipeline = SimpleNamespace(vae=vae, transformer=None, to=mock.Mock())
                with mock.patch.object(video.media_lora_state, "freeze_pipeline"), mock.patch.object(models, "load_pipeline", return_value=pipeline):
                    video._prepare_pipeline({}, models.PROFILES[architecture], {}, {"path": "model"}, "fp16", "cpu",
                                            SimpleNamespace(), SimpleNamespace(), SimpleNamespace(RESIDENT_TRANSFORMER_ARCHITECTURES=(), _load_swappable_video_addons=mock.Mock(return_value=([], []))))
                self.assertEqual(getattr(vae, "use_tiling", False), tiled)

    def test_generated_audio_is_muxed_and_both_tracks_decode(self):
        ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        with tempfile.TemporaryDirectory() as directory:
            destination = Path(directory, "video.webm")
            subprocess.run([ffmpeg, "-v", "error", "-y", "-f", "lavfi", "-i", "color=size=128x128:rate=8:duration=1", "-c:v", "libvpx-vp9", str(destination)], check=True, capture_output=True, creationflags=flags)
            audio = mock.Mock()
            audio.detach.return_value.float.return_value.cpu.return_value.numpy.return_value = np.zeros((1, 2, 24000), dtype=np.float32)
            video._mux_audio(destination, audio, 24000, 1)
            result = subprocess.run([ffmpeg, "-v", "error", "-i", str(destination), "-map", "0:v:0", "-map", "0:a:0", "-f", "null", "-"], capture_output=True, creationflags=flags)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertFalse(destination.with_suffix(".wav").exists())


if __name__ == "__main__":
    unittest.main()
