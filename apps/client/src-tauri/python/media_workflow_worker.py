from __future__ import annotations

import json
from pathlib import Path
import sys
import traceback

import numpy as np
from PIL import Image, ImageFilter, ImageOps


def progress(stage, fraction):
    print("MACHDOCH_PROGRESS " + json.dumps({"stage": stage, "progress": fraction}), file=sys.stderr, flush=True)


def load_image(path: str) -> Image.Image:
    with Image.open(path) as source:
        if source.width * source.height > 25_000_000:
            raise ValueError("Image is too large. Resize it before this step.")
        return ImageOps.exif_transpose(source).convert("RGBA")


def select_mask(masks, selection: str, invert: bool, grow: int, feather: int):
    if len(masks) == 0:
        raise ValueError("No objects matched. Change Object.")
    masks = np.asarray(masks, dtype=bool)
    if selection == "largest":
        selected = masks[int(masks.sum(axis=(1, 2)).argmax())]
    elif selection == "all":
        selected = masks.any(axis=0)
    else:
        raise ValueError("Choose a valid object selection.")
    if not selected.any():
        raise ValueError("No objects matched. Change Object.")
    if invert:
        selected = ~selected
    if not selected.any():
        raise ValueError("The surrounding area is empty. Change the selection.")
    return refine_mask(Image.fromarray(selected.astype(np.uint8) * 255), grow, feather)


def refine_mask(image, grow, feather, region="selection", boundary_width=8):
    if region == "surroundings":
        image = ImageOps.invert(image)
    if grow:
        image = image.filter((ImageFilter.MaxFilter if grow > 0 else ImageFilter.MinFilter)(2 * abs(grow) + 1))
    if region == "boundary":
        if type(boundary_width) is not int or not 1 <= boundary_width <= 64:
            raise ValueError("Choose a boundary radius from 1 to 64 pixels.")
        binary = image.point(lambda value: 255 if value >= 128 else 0)
        expanded = np.asarray(binary.filter(ImageFilter.MaxFilter(2 * boundary_width + 1)))
        contracted = np.asarray(binary.filter(ImageFilter.MinFilter(2 * boundary_width + 1)))
        image = Image.fromarray(expanded - contracted)
    elif region not in ("selection", "surroundings"):
        raise ValueError("Choose the selection, its surroundings, or its boundary.")
    if feather:
        image = image.filter(ImageFilter.GaussianBlur(feather))
    if image.getbbox() is None:
        raise ValueError("The mask is empty. Reduce shrinking or paint a selection.")
    return image


def prepare_mask(request):
    from media_diffusers_worker import _rasterize_edit_mask

    source = load_image(request["imagePath"])
    if request.get("maskPath"):
        with Image.open(request["maskPath"]) as image:
            mask = image.convert("L")
        if mask.size != source.size:
            raise ValueError("The mask dimensions do not match the image.")
    else:
        mask = _rasterize_edit_mask(request["editMask"], source.width, source.height)
    region = request.get("region", "selection")
    boundary_width = request.get("boundaryWidth", 8)
    mask = refine_mask(mask, request["grow"], request["feather"], region, boundary_width)
    mask.save(Path(request["outputDirectory"]) / "output.png")
    return {"width": source.width, "height": source.height, "selectedPixels": int((np.asarray(mask) > 0).sum()), "grow": request["grow"], "feather": request["feather"], "region": region, "boundaryWidth": boundary_width if region == "boundary" else None}


def check_image(request, torch, device):
    from media_visual_check import visual_check

    source = load_image(request["imagePath"])
    reference = load_image(request["referencePath"]) if request.get("referencePath") else None
    return visual_check(request, source, reference, torch, device, progress)


def image_mask(request):
    image = load_image(request["imagePath"])
    channels = {"red": "R", "green": "G", "blue": "B", "alpha": "A"}
    channel = request["channel"]
    if channel == "luminance":
        mask = image.convert("L")
    elif channel in channels:
        mask = image.getchannel(channels[channel])
    else:
        raise ValueError("Choose an image channel for the mask.")
    if request["invert"]:
        mask = ImageOps.invert(mask)
    mask.save(Path(request["outputDirectory"]) / "output.png")
    return {"width": mask.width, "height": mask.height, "channel": channel, "inverted": request["invert"]}


def composite_masks(first, second, operation):
    if first.size != second.size:
        raise ValueError("The masks must have matching dimensions.")
    destination = np.asarray(first.convert("L"), dtype=np.float32) / 255.0
    source = np.asarray(second.convert("L"), dtype=np.float32) / 255.0
    if operation == "add":
        result = destination + source
    elif operation == "subtract":
        result = destination - source
    elif operation == "multiply":
        result = destination * source
    else:
        raise ValueError("Choose Add, Subtract, or Multiply for the masks.")
    return Image.fromarray(np.round(result.clip(0, 1) * 255).astype(np.uint8))


def mask_composite(request):
    with Image.open(request["imagePath"]) as first, Image.open(request["maskPath"]) as second:
        result = composite_masks(first, second, request["operation"])
    result.save(Path(request["outputDirectory"]) / "output.png")
    return {"width": result.width, "height": result.height, "operation": request["operation"]}


def segment(request, torch, device):
    from transformers import AutoModelForImageTextToText, AutoProcessor

    progress("Loading Molmo 3", 0.1)
    source = load_image(request["imagePath"])
    processor = AutoProcessor.from_pretrained(request["modelPath"], local_files_only=True, trust_remote_code=False)
    model = AutoModelForImageTextToText.from_pretrained(
        request["modelPath"], local_files_only=True, trust_remote_code=False,
        dtype=torch.float32 if device == "cpu" else torch.bfloat16, device_map={"": device},
    ).eval()
    messages = [{"role": "user", "content": [
        {"type": "image", "image": source.convert("RGB")},
        {"type": "text", "text": f"Segment {request['query'].strip().rstrip('.')}."},
    ]}]
    inputs = processor.apply_chat_template(
        messages, add_generation_prompt=True, tokenize=True, return_dict=True, return_tensors="pt",
    ).to(device)
    progress("Selecting objects", 0.5)
    with torch.inference_mode():
        answer = model.generate(**inputs, max_new_tokens=512, do_sample=False, return_dict_in_generate=True)
    tokens = answer.sequences[:, inputs["input_ids"].shape[1]:]
    elements = processor.post_process_grounding(tokens, answer.grounding, inputs, target_sizes=[[(source.height, source.width)]])[0]
    masks = [mask.cpu().numpy() for element in elements if element["type"] == "segmentation" for mask in element["masks"]]
    mask = select_mask(masks, request["selection"], request["invert"], request["grow"], request["feather"])
    mask.save(Path(request["outputDirectory"]) / "output.png")
    return {"width": source.width, "height": source.height, "matches": len(masks), "selectedPixels": int((np.asarray(mask) > 0).sum())}


def generate_prompt(request, torch, device):
    from transformers import AutoModelForCausalLM, AutoTokenizer

    progress("Loading text model", 0.1)
    path = request["modelPath"]
    tokenizer = AutoTokenizer.from_pretrained(path, local_files_only=True, trust_remote_code=False)
    model = AutoModelForCausalLM.from_pretrained(path, local_files_only=True, trust_remote_code=False, dtype=torch.float32 if device == "cpu" else torch.bfloat16).to(device).eval()
    messages = [{"role": "system", "content": request["instructions"]}, {"role": "user", "content": request["prompt"]}]
    text = tokenizer.apply_chat_template(messages, tokenize=False, add_generation_prompt=True, enable_thinking=False)
    inputs = tokenizer(text, return_tensors="pt").to(device)
    if inputs["input_ids"].shape[1] > 8192:
        raise ValueError("Prompt input is too long. Shorten the brief or instructions.")
    progress("Writing prompt", 0.5)
    with torch.inference_mode():
        outputs = model.generate(**inputs, max_new_tokens=request["maxTokens"], do_sample=False)
    prompt = tokenizer.decode(outputs[0][inputs["input_ids"].shape[1]:], skip_special_tokens=True).strip()
    if not prompt or len(prompt) > 8000:
        raise ValueError("The text model returned no usable prompt. Revise Instructions.")
    return {"prompt": prompt, "modelType": model.config.model_type}


def main():
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    request = json.load(sys.stdin)
    command = sys.argv[1]
    if command == "lip-sync":
        from media_lip_sync import lip_sync

        print(json.dumps({"schemaVersion": 1, **lip_sync(request, progress)}))
        return
    if command == "edit-video":
        from media_kiwi_edit import edit_video

        print(json.dumps({"schemaVersion": 1, **edit_video(request, progress)}))
        return
    if command in ("video-sequence", "video-audio", "training-video-inspect"):
        from media_video_composition import inspect_video, video_audio, video_sequence

        video_operations = {"video-sequence": video_sequence, "video-audio": video_audio}
        result = (inspect_video(request, progress, require_webm=False) if command == "training-video-inspect"
                  else video_operations[command](request, progress))
        print(json.dumps({"schemaVersion": 1, **result}))
        return
    image_operations = {"prepare-mask": prepare_mask, "image-mask": image_mask, "mask-composite": mask_composite}
    if command in image_operations:
        print(json.dumps({"schemaVersion": 1, **image_operations[command](request)}))
        return
    if command == "canny":
        from media_controlnet import preprocess

        print(json.dumps({"schemaVersion": 1, **preprocess(request, command)}))
        return
    import torch
    from media_diffusers_worker import _device

    device, _, _ = _device(torch)
    if command == "depth-map":
        from media_controlnet import preprocess
        from media_diffusers_worker import _configure_amd_convolution_backend

        _configure_amd_convolution_backend(torch, device)
        print(json.dumps({"schemaVersion": 1, **preprocess(request, command, torch, device)}))
        return
    if command in ("upscale", "upscale-video"):
        from media_upscale import upscale, upscale_video
        from media_diffusers_worker import _configure_amd_convolution_backend

        _configure_amd_convolution_backend(torch, device)
        result = (upscale if command == "upscale" else upscale_video)(request, torch, device, progress)
        print(json.dumps({"schemaVersion": 1, **result}))
        return
    handlers = {"segment": segment, "visual-check": check_image, "generate-prompt": generate_prompt}
    if command not in handlers:
        raise ValueError("Unknown workflow operation")
    result = handlers[command](request, torch, device)
    print(json.dumps({"schemaVersion": 1, **result}))


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        traceback.print_exc(file=sys.stderr)
        print(json.dumps({"schemaVersion": 1, "error": str(error)}))
        sys.exit(2)
