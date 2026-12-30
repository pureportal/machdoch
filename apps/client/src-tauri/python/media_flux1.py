from __future__ import annotations

from pathlib import Path
from typing import Any


def load_transformer(diffusers: Any, directory: Path, dtype: Any) -> Any:
    from accelerate import init_empty_weights
    from accelerate.utils import set_module_tensor_to_device
    from diffusers.quantizers import DiffusersAutoQuantizer
    from fizgig.utils.safetensors import ShardedSafetensorsReader

    quantizer = DiffusersAutoQuantizer.from_config(diffusers.BitsAndBytesConfig(
        load_in_4bit=True, bnb_4bit_quant_type="nf4", bnb_4bit_compute_dtype=dtype,
    ), pre_quantized=False)
    device_map = quantizer.update_device_map(None)
    quantizer.validate_environment(device_map=device_map)
    configuration = diffusers.FluxTransformer2DModel.load_config(str(directory), local_files_only=True)
    with init_empty_weights():
        transformer = diffusers.FluxTransformer2DModel.from_config(configuration)
    quantizer.preprocess_model(transformer, device_map=device_map)
    device = device_map[""]
    with ShardedSafetensorsReader(directory) as weights:
        if {name: spec.shape for name, spec in weights.specs.items()} != {
                name: tuple(tensor.shape) for name, tensor in transformer.state_dict().items()}:
            raise ValueError("The FLUX.1 transformer weights do not match the model. Reinstall the model.")
        for name in weights.keys():
            tensor = weights.get_tensor(name, device=device, dtype=dtype)
            if quantizer.check_if_quantized_param(transformer, tensor, name, {}):
                quantizer.create_quantized_param(transformer, tensor, name, device, {})
            else:
                set_module_tensor_to_device(transformer, name, device, value=tensor, dtype=dtype)
    quantizer.postprocess_model(transformer)
    transformer.hf_quantizer = quantizer
    transformer.register_to_config(_name_or_path=str(directory), _pre_quantization_dtype=dtype,
                                   quantization_config=quantizer.quantization_config)
    return transformer.eval()


def load_pipeline(diffusers: Any, root: Path, dtype: Any) -> Any:
    import torch
    from diffusers.quantizers import PipelineQuantizationConfig

    pipeline = diffusers.FluxPipeline.from_pretrained(
        str(root), dtype=dtype, local_files_only=True, use_safetensors=True, trust_remote_code=False,
        transformer=None,
        quantization_config=PipelineQuantizationConfig(
            quant_backend="bitsandbytes_4bit",
            quant_kwargs={"load_in_4bit": True, "bnb_4bit_quant_type": "nf4", "bnb_4bit_compute_dtype": dtype},
            components_to_quantize=["text_encoder_2"],
        ),
    )
    torch.cuda.empty_cache()
    pipeline.register_modules(transformer=load_transformer(diffusers, root / "transformer", dtype))
    pipeline.set_progress_bar_config(disable=True)
    return pipeline
