from __future__ import annotations

from fractions import Fraction
import gc
import math
from pathlib import Path
import tempfile

import numpy as np
from PIL import Image, ImageOps
import torch
from torch import nn

from media_lip_sync import integer_setting
from media_video_composition import (
    _absolute_path, _decode, _has_alpha, _input_file, _output_directory, _run_ffmpeg,
)
from media_video_io import decode_frames, encode_frames


MAX_FRAMES = 81
MAX_SECONDS = 10
MAX_PIXELS = 1280 * 704
SPATIAL_MULTIPLE = 32
SIGMA_SHIFT = 5.0
SIGMA_MINIMUM = 0.003 / 1.002
CONTEXT_FRAMES = 16
CONTEXT_FRAME_PIXELS = 262_144
REFERENCE_PIXELS = 768 * 28 * 28
QUERY_TOKEN = "<|object_ref_start|>"
VAE_TILE = 256
VAE_TILE_STRIDE = 192
SYSTEM_PROMPT = (
    "You will be given an image and instruction. Please describe the content of the image in detail "
    "based on instruction in your own words."
)


def evenly_spaced(count: int, limit: int) -> list[int]:
    if count <= limit:
        return list(range(count))
    return [round(index * (count - 1) / (limit - 1)) for index in range(limit)]


def output_size(width: int, height: int) -> tuple[int, int]:
    scale = min(1.0, math.sqrt(MAX_PIXELS / (width * height)))
    return tuple(
        max(SPATIAL_MULTIPLE, int(side * scale / SPATIAL_MULTIPLE + 1e-6) * SPATIAL_MULTIPLE)
        for side in (width, height)
    )


def noise_levels(steps: int) -> torch.Tensor:
    sigmas = torch.linspace(1.0, SIGMA_MINIMUM, steps + 1)[:-1]
    shifted = SIGMA_SHIFT * sigmas / (1 + (SIGMA_SHIFT - 1) * sigmas)
    return torch.cat((shifted, torch.zeros(1)))


def read_frames(ffmpeg: str, path: Path, video, indices: list[int], size: tuple[int, int]) -> list[Image.Image]:
    wanted = set(indices)
    return [
        Image.fromarray(frame).resize(size, Image.Resampling.LANCZOS)
        for index, frame in enumerate(decode_frames(ffmpeg, path, video.width, video.height))
        if index in wanted
    ]


def limit_pixels(image: Image.Image, maximum: int) -> Image.Image:
    from transformers.models.qwen2_vl.image_processing_qwen2_vl import smart_resize

    height, width = smart_resize(image.height, image.width, factor=28, min_pixels=4 * 28 * 28, max_pixels=maximum)
    return image.resize((width, height))


def connector() -> nn.Sequential:
    return nn.Sequential(nn.Linear(2048, 3072), nn.GELU(approximate="tanh"), nn.Linear(3072, 3072))


def connect(weights: dict, prefix: str, features: torch.Tensor) -> torch.Tensor:
    module = connector().to(features.device, features.dtype)
    module.load_state_dict({key.removeprefix(f"{prefix}."): value for key, value in weights.items() if key.startswith(f"{prefix}.")})
    return module(features)


def edit_context(root: Path, device, prompt: str, frames: list[Image.Image], reference: Image.Image | None) -> torch.Tensor:
    from safetensors.torch import load_file
    from transformers import AutoConfig, AutoProcessor, Qwen2_5_VLForConditionalGeneration

    encoder = root / "mllm_encoder"
    processor = AutoProcessor.from_pretrained(root / "processor", local_files_only=True, trust_remote_code=False)
    model = Qwen2_5_VLForConditionalGeneration.from_pretrained(
        encoder, config=AutoConfig.from_pretrained(root / "processor/qwen_config.json", trust_remote_code=False),
        dtype=torch.bfloat16, device_map={"": device}, local_files_only=True,
    ).eval()
    weights = load_file(encoder / "diffusion_pytorch_model.safetensors", device=str(device))
    queries = weights["ref_queries" if reference else "video_queries"]
    clip = [limit_pixels(frames[index], CONTEXT_FRAME_PIXELS) for index in evenly_spaced(len(frames), CONTEXT_FRAMES)]
    content = [{"type": "video"}, {"type": "text", "text": prompt}]
    images = None
    if reference:
        images = [limit_pixels(reference, REFERENCE_PIXELS)]
        content[1]["text"] += " Use the reference input from last frame."
        content.append({"type": "image"})
    content.append({"type": "text", "text": QUERY_TOKEN * len(queries)})
    text = processor.apply_chat_template([
        {"role": "system", "content": [{"type": "text", "text": SYSTEM_PROMPT}]},
        {"role": "user", "content": content},
    ], tokenize=False, add_generation_prompt=False)
    inputs = processor(
        text=[text], images=images, videos=[np.stack([np.asarray(frame) for frame in clip])],
        video_metadata=[{"fps": 2.0, "total_num_frames": len(clip), "frames_indices": list(range(len(clip)))}],
        do_sample_frames=False, return_tensors="pt",
    ).to(device, torch.bfloat16)
    tokens = inputs["input_ids"][0]
    query_positions = tokens == processor.tokenizer.convert_tokens_to_ids(QUERY_TOKEN)

    def insert_queries(_module, _inputs, embeddings):
        embeddings = embeddings.clone()
        embeddings[0, query_positions] = queries.to(embeddings.dtype)
        return embeddings

    handle = model.get_input_embeddings().register_forward_hook(insert_queries)
    try:
        hidden = model.model(**inputs, use_cache=False).last_hidden_state
    finally:
        handle.remove()
    context = connect(weights, "connector", hidden[:, query_positions])
    if reference:
        image_positions = tokens == processor.tokenizer.convert_tokens_to_ids("<|image_pad|>")
        context = torch.cat((connect(weights, "ref_connector", hidden[:, image_positions]), context), dim=1)
    return context


class Latents:
    def __init__(self, root: Path, device):
        from diffusers import AutoencoderKLWan

        self.vae = AutoencoderKLWan.from_pretrained(
            root / "vae", torch_dtype=torch.float16, local_files_only=True,
        ).to(device).eval()
        self.vae.enable_tiling(
            tile_sample_min_height=VAE_TILE, tile_sample_min_width=VAE_TILE,
            tile_sample_stride_height=VAE_TILE_STRIDE, tile_sample_stride_width=VAE_TILE_STRIDE,
        )
        shape = (1, self.vae.config.z_dim, 1, 1, 1)
        self.mean = torch.tensor(self.vae.config.latents_mean, device=device).view(shape)
        self.deviation = torch.tensor(self.vae.config.latents_std, device=device).view(shape)

    def encode(self, frames: list[Image.Image]) -> torch.Tensor:
        pixels = torch.from_numpy(np.stack([np.asarray(frame) for frame in frames])).to(self.mean.device)
        pixels = (pixels.float() / 127.5 - 1).permute(3, 0, 1, 2).unsqueeze(0)
        return (self.vae.encode(pixels.half()).latent_dist.mode().float() - self.mean) / self.deviation

    def decode(self, latents: torch.Tensor) -> np.ndarray:
        video = self.vae.decode((latents.float() * self.deviation + self.mean).half()).sample[0]
        return ((video.float() + 1) * 127.5).clamp(0, 255).permute(1, 2, 3, 0).to("cpu", torch.uint8).numpy()


class GuidedPatchEmbedding(nn.Module):
    def __init__(self, latent_embedding: nn.Module, source: torch.Tensor, reference: torch.Tensor | None):
        super().__init__()
        self.latent_embedding = latent_embedding
        self.source = source
        self.reference = reference
        self.sigma = 1.0

    def forward(self, latents: torch.Tensor) -> torch.Tensor:
        frames = self.source.shape[2]
        embedded = self.latent_embedding(latents[:, :, :frames]) + self.source * self.sigma
        return embedded if self.reference is None else torch.cat((embedded, self.reference), dim=2)


def embed_condition(root: Path, name: str, latents: torch.Tensor) -> torch.Tensor:
    from safetensors.torch import load_file

    weights = load_file(root / name / "diffusion_pytorch_model.safetensors", device=str(latents.device))
    return nn.functional.conv3d(
        latents.to(torch.bfloat16), weights["patch_embedding.weight"], weights["patch_embedding.bias"], stride=(1, 2, 2),
    )


def load_transformer(folder: Path, device) -> nn.Module:
    from accelerate import init_empty_weights
    from diffusers import WanTransformer3DModel
    from safetensors.torch import load_file

    with init_empty_weights():
        transformer = WanTransformer3DModel.from_config(WanTransformer3DModel.load_config(folder))
    weights = load_file(folder / "diffusion_pytorch_model.safetensors", device=str(device), backend="pread")
    full_precision = set(WanTransformer3DModel._keep_in_fp32_modules)
    transformer.load_state_dict({
        name: weight.float() if full_precision.intersection(name.split(".")) else weight
        for name, weight in weights.items()
    }, assign=True)
    return transformer.to(device).eval()


def denoise(root: Path, device, context, source, reference, steps: int, seed: int, progress) -> torch.Tensor:
    transformer = load_transformer(root / "transformer", device)
    guidance = GuidedPatchEmbedding(
        transformer.patch_embedding,
        embed_condition(root, "source_embedder", source),
        None if reference is None else embed_condition(root, "ref_embedder", reference),
    )
    transformer.patch_embedding = guidance
    transformer.condition_embedder.text_embedder = nn.Identity()
    latents = torch.randn(source.shape, generator=torch.Generator("cpu").manual_seed(seed)).to(device, torch.bfloat16)
    sigmas = noise_levels(steps).to(device)
    frames = latents.shape[2]
    for index, (sigma, following) in enumerate(zip(sigmas[:-1], sigmas[1:])):
        guidance.sigma = sigma.to(latents.dtype)
        model_input = latents if reference is None else torch.cat((latents, reference.to(latents.dtype)), dim=2)
        velocity = transformer(
            hidden_states=model_input, timestep=(sigma * 1000).to(latents.dtype).float().view(1),
            encoder_hidden_states=context, return_dict=False,
        )[0][:, :, :frames]
        latents = (latents + velocity * (following - sigma)).to(torch.bfloat16)
        torch.cuda.synchronize()
        progress("Editing video", 0.25 + 0.55 * (index + 1) / steps)
    return latents


def release_memory():
    gc.collect()
    torch.cuda.empty_cache()


def edit_video(request, progress):
    import imageio_ffmpeg
    from media_diffusers_worker import _device

    path = _input_file(request.get("inputPath"), "inputPath", webm=True)
    root = _absolute_path(request.get("modelPath"), "modelPath")
    output = _output_directory(request.get("outputDirectory"))
    prompt = str(request.get("prompt") or "").strip()
    if not prompt:
        raise ValueError("Describe the change to make.")
    steps = integer_setting(request, "numInferenceSteps", 10, 60)
    seed = integer_setting(request, "seed", 0, 4294967295)
    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    progress("Reading video", 0.01)
    streams = _decode(ffmpeg, path)
    video = streams["video"]
    if not video.contiguous:
        raise ValueError("Export the video at a constant frame rate, then retry.")
    if video.duration > MAX_SECONDS:
        raise ValueError(f"Trim the video to {MAX_SECONDS} seconds or less.")
    if _has_alpha(ffmpeg, path):
        raise ValueError("Add a background to the transparent video first.")
    device, device_label, _device_memory = _device(torch)
    if device != "cuda":
        raise ValueError("Video editing needs a supported graphics card.")
    indices = evenly_spaced(video.num_frames, MAX_FRAMES)
    size = output_size(video.width, video.height)
    frames = read_frames(ffmpeg, path, video, indices, size)
    fps = Fraction(video.fps) * len(frames) / video.num_frames
    padded = frames + [frames[-1]] * (-(len(frames) - 1) % 4)
    reference = None
    if request.get("referencePath") is not None:
        with Image.open(_input_file(request["referencePath"], "referencePath")) as image:
            reference = ImageOps.exif_transpose(image).convert("RGB")
    with torch.inference_mode():
        progress("Reading the instruction", 0.04)
        context = edit_context(root, device, prompt, padded, reference)
        release_memory()
        progress("Preparing video", 0.14)
        latents = Latents(root, device)
        source_latents = latents.encode(padded)
        reference_latents = latents.encode([ImageOps.pad(reference, size, color="white")]) if reference else None
        del latents
        release_memory()
        progress("Loading Kiwi-Edit", 0.2)
        edited = denoise(root, device, context, source_latents, reference_latents, steps, seed, progress)
        del source_latents, reference_latents, context
        release_memory()
        progress("Finishing video", 0.82)
        pixels = Latents(root, device).decode(edited)[:len(frames)]
    release_memory()
    output.mkdir(parents=True, exist_ok=True)
    destination = output / "output.webm"
    progress("Saving video", 0.95)
    with tempfile.TemporaryDirectory(prefix="edit-video-", dir=output.parent) as staging:
        silent = Path(staging) / "silent.webm"
        encode_frames(ffmpeg, silent, iter(pixels), fps, [
            "-c:v", "libvpx-vp9", "-crf", "18", "-b:v", "0", "-cpu-used", "4", "-pix_fmt", "yuv420p", "-threads", "4",
        ], alpha=False)
        _run_ffmpeg(ffmpeg, [
            "-i", str(silent), "-i", str(path), "-map", "0:v:0", "-map", "1:a:0?", "-c", "copy",
            "-map_metadata", "-1", "-n", str(destination),
        ], "Saving video")
    return {
        "device": device_label, "prompt": prompt, "seed": seed, "numInferenceSteps": steps,
        "output": {
            "fileName": destination.name, "width": size[0], "height": size[1], "numFrames": len(frames),
            "fps": float(fps), "durationSeconds": float(len(frames) / fps), "hasAudio": "audio" in streams,
        },
    }
