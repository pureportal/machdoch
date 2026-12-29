from __future__ import annotations

import gc
import os
from pathlib import Path

import torch
from safetensors import safe_open
from safetensors.torch import load_file, save_file


TEXT_ENCODERS = ("text_encoder", "text_encoder_2", "text_encoder_3")


def release_cached_memory(device: str) -> None:
    gc.collect()
    if device == "cuda":
        torch.cuda.empty_cache()
    elif device == "mps":
        torch.mps.empty_cache()


def text_encoders(pipeline) -> list[torch.nn.Module]:
    return [pipeline.components[name] for name in TEXT_ENCODERS if pipeline.components.get(name) is not None]


def remove_components(pipeline, names: tuple[str, ...]) -> None:
    pipeline.register_modules(**{name: None for name in names if name in pipeline.components})


def encode_caption(pipeline, caption: str, device: str, architecture: str) -> dict[str, torch.Tensor]:
    if architecture.startswith("flux-2"):
        from media_flux2_conditioning import encode_flux2_prompts

        return {"prompt": encode_flux2_prompts(pipeline, [caption], device)}
    if architecture == "sana":
        prompt, mask, _, _ = pipeline.encode_prompt(
            prompt=caption, device=device, do_classifier_free_guidance=False,
            max_sequence_length=300, complex_human_instruction=None,
        )
        return {"prompt": prompt, "mask": mask}
    if architecture.startswith("z-image"):
        prompts, _ = pipeline.encode_prompt(prompt=caption, device=device,
                                             do_classifier_free_guidance=False, max_sequence_length=512)
        prompt = prompts[0]
        mask = torch.arange(512, device=prompt.device) < prompt.shape[0]
        padded = torch.nn.functional.pad(prompt, (0, 0, 0, 512 - prompt.shape[0]))
        return {"prompt": padded.unsqueeze(0), "mask": mask.unsqueeze(0)}
    if architecture.startswith("flux-1"):
        prompt, pooled, _ = pipeline.encode_prompt(
            prompt=caption, prompt_2=None, device=device, max_sequence_length=256,
        )
    else:
        prompt, _, pooled, _ = pipeline.encode_prompt(
            prompt=caption, prompt_2=None, prompt_3=None,
            device=device, do_classifier_free_guidance=False, max_sequence_length=256,
        )
    return {"prompt": prompt, "pooled": pooled}


def encode_image(pipeline, pixels: torch.Tensor, architecture: str) -> dict[str, torch.Tensor]:
    if architecture.startswith("flux-2"):
        return {"mean": pipeline._encode_vae_image(pixels, generator=None)}
    if architecture == "sana":
        return {"mean": pipeline.vae.encode(pixels).latent}
    distribution = pipeline.vae.encode(pixels).latent_dist
    if architecture.startswith("z-image"):
        return {"mean": distribution.mode()}
    return {"mean": distribution.mean, "std": distribution.std}


def on_cpu(tensors: dict[str, torch.Tensor], problem: str) -> dict[str, torch.Tensor]:
    if any(not torch.isfinite(tensor).all() for tensor in tensors.values()):
        raise ValueError(problem)
    return {key: tensor.detach().cpu().contiguous() for key, tensor in tensors.items()}


def encode_captions(pipeline, samples: list[dict], device: str, architecture: str) -> list[dict[str, torch.Tensor]]:
    for encoder in text_encoders(pipeline):
        encoder.requires_grad_(False).eval().to(device)
    encoded = []
    for index, sample in enumerate(samples):
        encoded.append(on_cpu(encode_caption(pipeline, sample["caption"], device, architecture),
                              f"Caption {index + 1} could not be encoded. Change its text."))
        print(f"Preparing captions: {index + 1}/{len(samples)}", flush=True)
    return encoded


def cache_conditioning(pipeline, samples: list[dict], device: str, cache: Path,
                       signature: str, architecture: str, method: str) -> list[dict[str, torch.Tensor]]:
    if cache.is_file():
        with safe_open(cache, framework="pt") as saved:
            if saved.metadata().get("signature") != signature:
                raise ValueError("The training dataset or model changed. Start a new job.")
        encoded = [{} for _ in samples]
        for name, tensor in load_file(str(cache)).items():
            index, key = name.split(".")
            encoded[int(index)][key] = tensor
        return encoded
    pipeline.transformer.to("cpu")
    with torch.no_grad():
        encoded = ([{} for _ in samples] if method == "embedding"
                   else encode_captions(pipeline, samples, device, architecture))
        if method == "lora":
            remove_components(pipeline, TEXT_ENCODERS)
        else:
            for encoder in text_encoders(pipeline):
                encoder.to("cpu")
        release_cached_memory(device)
        pipeline.vae.requires_grad_(False).eval().to(device=device, dtype=torch.float32)
        for index, sample in enumerate(samples):
            pixels = torch.from_numpy(sample["pixels"]).permute(2, 0, 1).unsqueeze(0).to(device)
            encoded[index].update(on_cpu(encode_image(pipeline, pixels, architecture),
                                         f"Image {index + 1} could not be encoded. Choose another image."))
            print(f"Preparing images: {index + 1}/{len(samples)}", flush=True)
    temporary = cache.with_suffix(".tmp")
    save_file({f"{index}.{key}": tensor for index, sample in enumerate(encoded)
               for key, tensor in sample.items()}, str(temporary), metadata={"signature": signature})
    os.replace(temporary, cache)
    return encoded
