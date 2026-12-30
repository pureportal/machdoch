import json
import tempfile
import unittest
from pathlib import Path

import diffusers
import torch

from media_flux1 import load_transformer
from test_media_flux_training import tiny_pipeline


@unittest.skipUnless(torch.cuda.is_available(), "Quantization requires a GPU")
class Flux1LoadingTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name)
        torch.manual_seed(11)
        tiny_pipeline(True).transformer.save_pretrained(self.directory, max_shard_size="20KB")

    def test_streamed_transformer_matches_the_diffusers_loader(self):
        expected = diffusers.FluxTransformer2DModel.from_pretrained(
            str(self.directory), torch_dtype=torch.bfloat16, local_files_only=True,
            quantization_config=diffusers.BitsAndBytesConfig(
                load_in_4bit=True, bnb_4bit_quant_type="nf4", bnb_4bit_compute_dtype=torch.bfloat16,
            ),
        )
        loaded = load_transformer(diffusers, self.directory, torch.bfloat16)
        configurations = [{**model.config, "quantization_config": model.config.quantization_config.to_dict()}
                          for model in (loaded, expected)]
        self.assertEqual(*configurations)
        self.assertEqual(loaded.is_loaded_in_4bit, expected.is_loaded_in_4bit)
        self.assertEqual(loaded.training, expected.training)
        self.assertEqual(type(loaded.hf_quantizer), type(expected.hf_quantizer))
        weights = loaded.state_dict()
        self.assertEqual(set(weights), set(expected.state_dict()))
        for name, tensor in expected.state_dict().items():
            torch.testing.assert_close(weights[name], tensor, rtol=0, atol=0, msg=name)

    def test_incomplete_weights_are_rejected(self):
        index_path = self.directory / "diffusion_pytorch_model.safetensors.index.json"
        index = json.loads(index_path.read_text(encoding="utf-8"))
        index["weight_map"].pop("proj_out.weight")
        index_path.write_text(json.dumps(index), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "Reinstall the model"):
            load_transformer(diffusers, self.directory, torch.bfloat16)


if __name__ == "__main__":
    unittest.main()
