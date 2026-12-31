use std::{
    fs,
    path::{Path, PathBuf},
};

use serde_json::json;

use super::{inspect, inventory};

#[path = "model_package_flux2_tests.rs"]
mod flux2;

#[test]
fn anima_modular_packages_validate_conditioner_weights_and_component_paths() {
    let package = TestPackage::new();
    fs::remove_file(package.0.join("model_index.json")).unwrap();
    fs::create_dir(package.0.join("text_conditioner")).unwrap();
    fs::write(package.0.join("text_conditioner/config.json"), b"{}").unwrap();
    let specification = |class: &str, subfolder: &str| {
        json!([
            "diffusers", class, {
                "pretrained_model_name_or_path": "circlestone-labs/Anima-Base-v1.0-Diffusers",
                "subfolder": subfolder,
                "type_hint": ["diffusers", class]
            }
        ])
    };
    let mut index = json!({
        "_class_name": "AnimaModularPipeline",
        "transformer": specification("CosmosTransformer3DModel", "transformer"),
        "text_conditioner": specification("AnimaTextConditioner", "text_conditioner")
    });
    for (name, library, class) in [
        ("scheduler", "diffusers", "FlowMatchEulerDiscreteScheduler"),
        ("text_encoder", "transformers", "Qwen3Model"),
        ("tokenizer", "transformers", "Qwen2Tokenizer"),
        ("t5_tokenizer", "transformers", "T5TokenizerFast"),
        ("vae", "diffusers", "AutoencoderKLQwenImage"),
    ] {
        let root = package.0.join(name);
        fs::create_dir(&root).unwrap();
        let mut component = specification(class, name);
        component[0] = json!(library);
        component[2]["type_hint"][0] = json!(library);
        index[name] = component;
        let config = if name == "scheduler" {
            "scheduler_config.json"
        } else if class.contains("Tokenizer") {
            "tokenizer_config.json"
        } else {
            "config.json"
        };
        fs::write(root.join(config), b"{}").unwrap();
        if matches!(name, "text_encoder" | "vae") {
            fs::copy(
                package
                    .0
                    .join("transformer/diffusion_pytorch_model.safetensors"),
                root.join("model.safetensors"),
            )
            .unwrap();
        }
    }
    let index_path = package.0.join("modular_model_index.json");
    fs::write(&index_path, serde_json::to_vec(&index).unwrap()).unwrap();
    assert!(inventory(&package.0, true)
        .err()
        .unwrap()
        .contains("Missing safetensors weights for text_conditioner"));
    fs::copy(
        package
            .0
            .join("transformer/diffusion_pytorch_model.safetensors"),
        package
            .0
            .join("text_conditioner/diffusion_pytorch_model.safetensors"),
    )
    .unwrap();
    assert_eq!(
        inspect(&package.0)
            .unwrap()
            .detected_architecture
            .as_deref(),
        Some("anima")
    );
    let discovery = crate::media::model_discovery::discover_folder(&package.0, &[]).unwrap();
    assert_eq!(discovery.entries.len(), 1);
    assert_eq!(discovery.entries[0].kind, "diffusers-model");
    assert_eq!(discovery.entries[0].architecture.as_deref(), Some("anima"));
    index["text_conditioner"][2]["subfolder"] = json!("../external");
    fs::write(&index_path, serde_json::to_vec(&index).unwrap()).unwrap();
    assert!(inventory(&package.0, true).is_err());
}

#[test]
fn qwen_quantized_packages_require_a_valid_declared_transformer() {
    let package = TestPackage::new();
    fs::remove_file(
        package
            .0
            .join("transformer/diffusion_pytorch_model.safetensors"),
    )
    .unwrap();
    fs::write(
        package.0.join("transformer/model.gguf"),
        crate::gguf::fixture("qwen_image21", 12, 256, 144),
    )
    .unwrap();
    let mut index = json!({
        "_class_name": "QwenImage21Pipeline",
        "transformer": ["diffusers", "QwenImage21Transformer2DModel"],
        "machdoch_quantization": {"transformer": {"format": "gguf", "file": "transformer/model.gguf"}}
    });
    let index_path = package.0.join("model_index.json");
    fs::write(&index_path, serde_json::to_vec(&index).unwrap()).unwrap();
    let review = inspect(&package.0).unwrap();
    assert!(review.can_import);
    assert_eq!(
        review.detected_architecture.as_deref(),
        Some("qwen-image-2.1")
    );
    assert_eq!(review.tensor_count, 1);
    index["machdoch_quantization"]["transformer"]["file"] = json!("../model.gguf");
    fs::write(&index_path, serde_json::to_vec(&index).unwrap()).unwrap();
    assert!(inventory(&package.0, true).is_err());
    index
        .as_object_mut()
        .unwrap()
        .remove("machdoch_quantization");
    fs::write(&index_path, serde_json::to_vec(&index).unwrap()).unwrap();
    assert!(inventory(&package.0, true).is_err());
}

#[test]
fn original_qwen_gguf_packages_reject_other_transformer_architectures() {
    let package = TestPackage::new();
    fs::remove_file(
        package
            .0
            .join("transformer/diffusion_pytorch_model.safetensors"),
    )
    .unwrap();
    let checkpoint = package.0.join("transformer/model.gguf");
    let index = json!({
        "_class_name": "QwenImagePipeline",
        "transformer": ["diffusers", "QwenImageTransformer2DModel"],
        "machdoch_quantization": {"transformer": {"format": "gguf", "file": "transformer/model.gguf"}}
    });
    fs::write(
        package.0.join("model_index.json"),
        serde_json::to_vec(&index).unwrap(),
    )
    .unwrap();
    for architecture in ["qwen_image21", "flux"] {
        fs::write(
            &checkpoint,
            crate::gguf::fixture(architecture, 12, 256, 144),
        )
        .unwrap();
        assert!(inventory(&package.0, true)
            .err()
            .unwrap()
            .contains("does not match"));
    }
    fs::write(
        &checkpoint,
        crate::gguf::fixture("qwen_image", 12, 256, 144),
    )
    .unwrap();
    let review = inspect(&package.0).unwrap();
    assert!(review.can_import);
    assert_eq!(review.tensor_count, 1);
    assert!(review.detected_architecture.is_none());
}

#[test]
fn qwen_packages_require_complete_generative_encoder_weights() {
    let package = TestPackage::new();
    fs::create_dir(package.0.join("text_encoder")).unwrap();
    fs::write(package.0.join("text_encoder/config.json"), b"{}").unwrap();
    let index = json!({
        "_class_name": "QwenImage21Pipeline",
        "transformer": ["diffusers", "QwenImage21Transformer2DModel"],
        "text_encoder": ["transformers", "Qwen3VLForConditionalGeneration"]
    });
    fs::write(
        package.0.join("model_index.json"),
        serde_json::to_vec(&index).unwrap(),
    )
    .unwrap();
    assert!(inventory(&package.0, true)
        .err()
        .unwrap()
        .contains("Missing safetensors weights for text_encoder"));
    fs::copy(
        package
            .0
            .join("transformer/diffusion_pytorch_model.safetensors"),
        package.0.join("text_encoder/model.safetensors"),
    )
    .unwrap();
    assert!(inventory(&package.0, true).is_ok());
}

#[test]
#[ignore = "imports a real image package into the explicitly selected model store"]
fn external_image_model_package_import() {
    let root = PathBuf::from(
        std::env::var_os("MACHDOCH_IMAGE_MODEL_STORE").expect("Set MACHDOCH_IMAGE_MODEL_STORE"),
    );
    let request_path = PathBuf::from(
        std::env::var_os("MACHDOCH_IMAGE_MODEL_IMPORT_REQUEST")
            .expect("Set MACHDOCH_IMAGE_MODEL_IMPORT_REQUEST"),
    );
    let mut request: super::ImportMediaLocalModelRequest =
        serde_json::from_slice(&fs::read(request_path).unwrap()).unwrap();
    let paths = super::MediaRuntimePaths {
        _storage_lease: None,
        database: root.join("media.sqlite3"),
        blobs: root.join("blobs").join("sha256"),
    };
    super::database::initialize(&paths).unwrap();
    let review = inspect(Path::new(&request.source_path)).unwrap();
    assert!(review.can_import);
    assert!(review.tensor_count > 500);
    if let Some(detected) = review.detected_architecture {
        assert!(
            detected == request.architecture
                || super::open_models::by_architecture(&request.architecture).is_some_and(
                    |profile| profile.base_architecture.as_deref() == Some(detected.as_str())
                ),
            "Detected family {detected} does not match {}",
            request.architecture
        );
    }
    request.source_path = review.source_path;
    request.review_token = review.review_token;
    let result = super::model_import::import_reviewed(&paths, &request).unwrap();
    let catalog = super::database::get_model_catalog(&paths, &Default::default()).unwrap();
    let model = catalog
        .models
        .iter()
        .find(|model| model.id == result.model_id)
        .unwrap();
    assert_eq!(
        model.architecture.as_deref(),
        Some(request.architecture.as_str())
    );
    println!("{}", serde_json::to_string(&result).unwrap());
}

#[test]
fn qwen_21_packages_identify_the_published_turbo_schedule() {
    let package = TestPackage::new();
    let profile: serde_json::Value =
        serde_json::from_str(include_str!("../../python/open_media_models.json")).unwrap();
    let turbo = profile
        .as_array()
        .unwrap()
        .iter()
        .find(|profile| profile["architecture"] == "qwen-image-2.1-turbo")
        .unwrap();
    let mut index = json!({"_class_name": "QwenImage21Pipeline", "transformer": ["diffusers", "QwenImage21Transformer2DModel"]});
    let index_path = package.0.join("model_index.json");
    fs::write(&index_path, serde_json::to_vec(&index).unwrap()).unwrap();
    assert_eq!(
        inspect(&package.0)
            .unwrap()
            .detected_architecture
            .as_deref(),
        Some("qwen-image-2.1")
    );
    index["sample_sigmas"] = turbo["sampleSigmas"].clone();
    fs::write(&index_path, serde_json::to_vec(&index).unwrap()).unwrap();
    assert_eq!(
        inspect(&package.0)
            .unwrap()
            .detected_architecture
            .as_deref(),
        Some("qwen-image-2.1-turbo")
    );
    index["sample_sigmas"] = json!([1.0, 0.5]);
    fs::write(&index_path, serde_json::to_vec(&index).unwrap()).unwrap();
    assert!(inspect(&package.0)
        .unwrap_err()
        .contains("sampling schedule"));
}

#[test]
fn sdxl_student_import_rejects_unpublished_binary_weights() {
    for architecture in [
        "stable-diffusion-xl-dmad-4step",
        "stable-diffusion-xl-dmad-1step",
    ] {
        let package = TestPackage::new();
        let profile = super::open_models::by_architecture(architecture).unwrap();
        let target = package
            .0
            .join(&profile.distillation.as_ref().unwrap().checkpoint_file);
        fs::create_dir_all(target.parent().unwrap()).unwrap();
        fs::write(target, b"different student weights").unwrap();
        assert!(inventory(&package.0, true)
            .err()
            .unwrap()
            .contains("published student checkpoint"));
    }
}

#[test]
#[ignore = "requires the released SDXL students and base components"]
fn live_sdxl_student_folder_passes_import_review() {
    let root = PathBuf::from(
        std::env::var("MACHDOCH_SDXL_DMAD_TEST_ROOT").expect("set the live SDXL DMAD folder"),
    );
    let package = inventory(&root, true).unwrap();
    let inspection = inspect(&root).unwrap();
    assert!(inspection.can_import);
    assert_eq!(
        inspection.detected_architecture.as_deref(),
        Some("stable-diffusion-xl-dmad-4step")
    );
    assert_eq!(inspection.suggested_display_name, "SDXL DMAD 4-step");
    assert_eq!(
        inspection.available_architectures,
        vec![
            "stable-diffusion-xl-dmad-4step",
            "stable-diffusion-xl-dmad-1step"
        ]
    );
    for architecture in [
        "stable-diffusion-xl-dmad-4step",
        "stable-diffusion-xl-dmad-1step",
    ] {
        let profile = super::open_models::by_architecture(architecture).unwrap();
        super::validate_student_package(&package, profile).unwrap();
    }
    println!(
        "Reviewed {} bytes and both published SDXL students",
        package.bytes
    );
}

fn h3_student_package() -> TestPackage {
    let package = TestPackage::new();
    let mut index = serde_json::Map::new();
    index.insert("_class_name".to_string(), json!("MiniMaxH3ModularPipeline"));
    for (name, library, class) in [
        ("transformer", "diffusers", "MiniMaxH3Transformer3DModel"),
        (
            "text_encoder",
            "transformers",
            "Qwen3VLForConditionalGeneration",
        ),
        ("tokenizer", "transformers", "Qwen2TokenizerFast"),
        ("processor", "transformers", "Qwen3VLProcessor"),
        ("vae", "diffusers", "AutoencoderKLMiniMaxH3"),
        ("audio_vae", "diffusers", "AutoencoderKLMiniMaxH3Audio"),
        ("scheduler", "diffusers", "MiniMaxH3Scheduler"),
        ("audio_scheduler", "diffusers", "MiniMaxH3Scheduler"),
    ] {
        index.insert(
            name.to_string(),
            json!([library, class, {
                "type_hint": [library, class], "subfolder": name,
                "pretrained_model_name_or_path": "MiniMaxAI/MiniMax-H3",
                "variant": null, "revision": null
            }]),
        );
        let component = package.0.join(name);
        fs::create_dir_all(&component).unwrap();
        for config in [
            "config.json",
            "tokenizer_config.json",
            "scheduler_config.json",
        ] {
            fs::write(component.join(config), "{}").unwrap();
        }
        if name == "text_encoder" {
            fs::write(
                component.join("config.json"),
                serde_json::to_vec(&json!({
                    "model_type": "qwen3_vl",
                    "text_config": {
                        "model_type": "qwen3_vl_text",
                        "num_hidden_layers": 64,
                        "hidden_size": 5120
                    }
                }))
                .unwrap(),
            )
            .unwrap();
        }
        if name != "transformer" {
            fs::copy(
                package
                    .0
                    .join("transformer/diffusion_pytorch_model.safetensors"),
                component.join("diffusion_pytorch_model.safetensors"),
            )
            .unwrap();
        }
    }
    index.insert("transformer_ref".to_string(), json!(["diffusers", "MiniMaxH3Transformer3DModel", {
        "type_hint": ["diffusers", "MiniMaxH3Transformer3DModel"], "subfolder": "transformer_ref",
        "pretrained_model_name_or_path": "MiniMaxAI/MiniMax-H3"
    }]));
    fs::write(
        package.0.join("model_index.json"),
        serde_json::to_vec(&index).unwrap(),
    )
    .unwrap();
    package
}

#[test]
fn h3_student_import_uses_native_modular_components_without_the_reference_partition() {
    let package = h3_student_package();
    assert!(inventory(&package.0, true).is_ok());
    assert!(inspect(&package.0).unwrap().detected_architecture.is_none());
}

#[test]
fn h3_student_import_requires_original_text_encoder_weights() {
    let package = h3_student_package();
    fs::remove_file(
        package
            .0
            .join("text_encoder/diffusion_pytorch_model.safetensors"),
    )
    .unwrap();
    assert!(inventory(&package.0, true)
        .err()
        .unwrap()
        .contains("weights for text_encoder"));
}

#[test]
fn h3_student_import_rejects_an_incompatible_conditioner() {
    let package = h3_student_package();
    let path = package.0.join("text_encoder/config.json");
    let original: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    for (field, value) in [
        ("num_hidden_layers", json!(32)),
        ("num_hidden_layers", json!(51)),
        ("num_hidden_layers", json!("64")),
        ("hidden_size", json!(2560)),
        ("hidden_size", json!("5120")),
        ("model_type", json!("qwen3_text")),
    ] {
        let mut config = original.clone();
        config["text_config"][field] = value;
        fs::write(&path, serde_json::to_vec(&config).unwrap()).unwrap();
        assert!(inventory(&package.0, true)
            .err()
            .unwrap()
            .contains("original MiniMax-H3 Qwen3-VL"));
    }
    for config in [json!({}), json!({"text_config": null}), json!([])] {
        fs::write(&path, serde_json::to_vec(&config).unwrap()).unwrap();
        assert!(inventory(&package.0, true)
            .err()
            .unwrap()
            .contains("original MiniMax-H3 Qwen3-VL"));
    }
}

#[test]
fn h3_student_import_rejects_a_different_checkpoint_before_publication() {
    let package = h3_student_package();
    let student = super::open_models::by_architecture("minimax-h3-dmad-4step").unwrap();
    let target = package
        .0
        .join(&student.distillation.as_ref().unwrap().checkpoint_file);
    fs::create_dir_all(target.parent().unwrap()).unwrap();
    fs::copy(
        package
            .0
            .join("transformer/diffusion_pytorch_model.safetensors"),
        target,
    )
    .unwrap();
    let paths = super::MediaRuntimePaths {
        _storage_lease: None,
        database: package.0.join("media.sqlite3"),
        blobs: package.0.join("blobs"),
    };
    assert!(inspect(&package.0)
        .err()
        .unwrap()
        .contains("published student checkpoint"));
    assert!(!paths.database.exists());
}

#[test]
fn h3_student_import_rejects_modified_remote_component_specifications() {
    let package = h3_student_package();
    let path = package.0.join("model_index.json");
    let mut index: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    index["transformer"][2]["pretrained_model_name_or_path"] = json!("untrusted/custom-code");
    fs::write(path, serde_json::to_vec(&index).unwrap()).unwrap();
    assert!(inventory(&package.0, true)
        .err()
        .unwrap()
        .contains("Invalid modular component"));
}

#[test]
fn h3_student_import_rejects_missing_audio_components() {
    let package = h3_student_package();
    let path = package.0.join("model_index.json");
    let mut index: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    index.as_object_mut().unwrap().remove("audio_vae");
    fs::write(path, serde_json::to_vec(&index).unwrap()).unwrap();
    assert!(inventory(&package.0, true)
        .err()
        .unwrap()
        .contains("Missing MiniMax-H3 component: audio_vae"));
}

struct TestPackage(PathBuf);

impl TestPackage {
    fn audio() -> Self {
        let package = Self::new();
        for component in ["projection_model", "unet", "vocoder"] {
            fs::create_dir_all(package.0.join(component)).unwrap();
            fs::write(package.0.join(component).join("config.json"), "{}").unwrap();
            fs::copy(
                package
                    .0
                    .join("transformer/diffusion_pytorch_model.safetensors"),
                package
                    .0
                    .join(component)
                    .join("diffusion_pytorch_model.safetensors"),
            )
            .unwrap();
        }
        fs::write(
            package.0.join("model_index.json"),
            serde_json::to_vec(&json!({
                "_class_name": "AudioLDM2Pipeline",
                "projection_model": ["audioldm2", "AudioLDM2ProjectionModel"],
                "unet": ["audioldm2", "AudioLDM2UNet2DConditionModel"],
                "vocoder": ["transformers", "SpeechT5HifiGan"]
            }))
            .unwrap(),
        )
        .unwrap();
        package
    }

    fn new() -> Self {
        let root = std::env::temp_dir().join(format!(
            "machdoch-model-folder-test-{}",
            super::model_import::new_import_id().unwrap()
        ));
        fs::create_dir_all(root.join("transformer")).unwrap();
        fs::write(
            root.join("model_index.json"),
            serde_json::to_vec(&json!({
                "_class_name": "ZImagePipeline",
                "transformer": ["diffusers", "ZImageTransformer2DModel"]
            }))
            .unwrap(),
        )
        .unwrap();
        fs::write(root.join("transformer/config.json"), "{}").unwrap();
        let header = serde_json::to_vec(
            &json!({ "weight": { "dtype": "F32", "shape": [1], "data_offsets": [0, 4] } }),
        )
        .unwrap();
        let mut weights = (header.len() as u64).to_le_bytes().to_vec();
        weights.extend(header);
        weights.extend(1_f32.to_le_bytes());
        fs::write(
            root.join("transformer/diffusion_pytorch_model.safetensors"),
            weights,
        )
        .unwrap();
        Self(root)
    }
}

#[test]
fn flux2_trained_packages_preserve_variants_and_reject_distillation_mismatch() {
    for architecture in [
        "flux-2",
        "flux-2-klein-base-4b",
        "flux-2-klein-9b",
        "flux-2-klein-base-9b",
    ] {
        let package = TestPackage::new();
        let distilled = matches!(architecture, "flux-2" | "flux-2-klein-9b");
        let path = package.0.join("model_index.json");
        let mut index = json!({
            "_class_name": "Flux2KleinPipeline",
            "_machdoch_training_architecture": architecture,
            "is_distilled": distilled,
            "transformer": ["diffusers", "Flux2Transformer2DModel"]
        });
        fs::write(&path, serde_json::to_vec(&index).unwrap()).unwrap();
        assert_eq!(
            inspect(&package.0)
                .unwrap()
                .detected_architecture
                .as_deref(),
            Some(architecture)
        );
        index["is_distilled"] = json!(!distilled);
        fs::write(&path, serde_json::to_vec(&index).unwrap()).unwrap();
        assert!(inspect(&package.0).err().unwrap().contains("is_distilled"));
    }
}

#[test]
fn flux2_publisher_packages_detect_width_and_distillation_and_reject_wrong_variants() {
    for (heads, distilled, architecture, other) in [
        (24, true, "flux-2", "flux-2-klein-base-4b"),
        (24, false, "flux-2-klein-base-4b", "flux-2-klein-base-9b"),
        (32, true, "flux-2-klein-9b", "flux-2"),
        (32, false, "flux-2-klein-base-9b", "flux-2-klein-9b"),
    ] {
        let package = TestPackage::new();
        let index_path = package.0.join("model_index.json");
        let mut index = json!({"_class_name": "Flux2KleinPipeline", "is_distilled": distilled,
            "transformer": ["diffusers", "Flux2Transformer2DModel"]});
        fs::write(&index_path, serde_json::to_vec(&index).unwrap()).unwrap();
        fs::write(
            package.0.join("transformer/config.json"),
            serde_json::to_vec(&json!({"num_attention_heads": heads, "attention_head_dim": 128}))
                .unwrap(),
        )
        .unwrap();
        let inspection = inspect(&package.0).unwrap();
        assert_eq!(
            inspection.detected_architecture.as_deref(),
            Some(architecture)
        );
        let paths = super::MediaRuntimePaths {
            _storage_lease: None,
            database: package.0.join("media.sqlite3"),
            blobs: package.0.join("blobs"),
        };
        let request = super::ImportMediaLocalModelRequest {
            source_path: package.0.to_str().unwrap().to_string(),
            review_token: inspection.review_token,
            display_name: "Klein model".into(),
            architecture: other.into(),
            source_url: None,
            license_name: None,
            commercial_use: None,
            accept_license: true,
        };
        let error = super::import_reviewed(&paths, &request).err().unwrap();
        assert!(
            error.contains("does not match"),
            "{architecture} -> {other}: {error}"
        );
        assert!(!paths.database.exists());
        if !distilled {
            index.as_object_mut().unwrap().remove("is_distilled");
            fs::write(&index_path, serde_json::to_vec(&index).unwrap()).unwrap();
            assert_eq!(
                inspect(&package.0)
                    .unwrap()
                    .detected_architecture
                    .as_deref(),
                Some(architecture)
            );
            index["is_distilled"] = json!(distilled);
        }
        index["_machdoch_training_architecture"] = json!(architecture);
        fs::write(&index_path, serde_json::to_vec(&index).unwrap()).unwrap();
        fs::write(package.0.join("transformer/config.json"), serde_json::to_vec(
            &json!({"num_attention_heads": if heads == 24 { 32 } else { 24 }, "attention_head_dim": 128})).unwrap()).unwrap();
        assert!(inspect(&package.0)
            .err()
            .unwrap()
            .contains("transformer configuration"));
    }
}

#[test]
#[ignore = "requires the exact publisher Klein Base 4B package"]
fn detects_external_flux2_publisher_package() {
    let source = PathBuf::from(
        std::env::var("MACHDOCH_FLUX2_SOURCE_FOLDER").expect("Set the publisher source folder"),
    );
    let inspection = inspect(&source).unwrap();
    assert!(inspection.can_import);
    assert_eq!(
        inspection.detected_architecture.as_deref(),
        Some("flux-2-klein-base-4b")
    );
    println!("{}", serde_json::to_string(&inspection).unwrap());
}

#[test]
fn all_flux2_variants_publish_resolve_and_reimport() {
    for (heads, distilled, architecture) in [
        (24, true, "flux-2"),
        (24, false, "flux-2-klein-base-4b"),
        (32, true, "flux-2-klein-9b"),
        (32, false, "flux-2-klein-base-9b"),
    ] {
        let package = TestPackage::new();
        let workspace = TestPackage::new();
        fs::write(
            package.0.join("model_index.json"),
            serde_json::to_vec(&json!({
                "_class_name": "Flux2KleinPipeline", "is_distilled": distilled,
                "transformer": ["diffusers", "Flux2Transformer2DModel"]
            }))
            .unwrap(),
        )
        .unwrap();
        fs::write(
            package.0.join("transformer/config.json"),
            serde_json::to_vec(&json!({
                "num_attention_heads": heads, "attention_head_dim": 128
            }))
            .unwrap(),
        )
        .unwrap();
        let paths = super::MediaRuntimePaths {
            _storage_lease: None,
            database: workspace.0.join("media.sqlite3"),
            blobs: workspace.0.join("blobs"),
        };
        super::database::initialize(&paths).unwrap();
        verify_training_export(&paths, &package.0, architecture);
    }
}

#[test]
fn audioldm_native_components_can_be_imported() {
    let package = TestPackage::audio();
    let inspection = inspect(&package.0).unwrap();
    assert!(inspection.can_import);
    assert_eq!(
        inspection.detected_architecture.as_deref(),
        Some("audioldm-2")
    );
}

#[test]
fn trained_stable_diffusion_folders_are_detected_by_pipeline_and_encoder() {
    for (pipeline, dimension, architecture) in [
        ("StableDiffusionXLPipeline", 768, "stable-diffusion-xl"),
        ("StableDiffusionPipeline", 768, "stable-diffusion-1"),
        ("StableDiffusionPipeline", 1024, "stable-diffusion-2"),
    ] {
        let package = TestPackage::new();
        fs::create_dir(package.0.join("text_encoder")).unwrap();
        fs::write(
            package.0.join("text_encoder/config.json"),
            serde_json::to_vec(&json!({"hidden_size": dimension})).unwrap(),
        )
        .unwrap();
        fs::copy(
            package
                .0
                .join("transformer/diffusion_pytorch_model.safetensors"),
            package.0.join("text_encoder/model.safetensors"),
        )
        .unwrap();
        fs::write(
            package.0.join("model_index.json"),
            serde_json::to_vec(&json!({
                "_class_name": pipeline, "text_encoder": ["transformers", "CLIPTextModel"],
                "transformer": ["diffusers", "UNet2DConditionModel"]
            }))
            .unwrap(),
        )
        .unwrap();
        let inspection = inspect(&package.0).unwrap();
        assert!(inspection.can_import);
        assert_eq!(
            inspection.detected_architecture.as_deref(),
            Some(architecture)
        );
    }
}

#[test]
fn audioldm_namespace_does_not_accept_other_repository_classes() {
    let package = TestPackage::audio();
    let path = package.0.join("model_index.json");
    let mut index: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    index["projection_model"][1] = json!("CustomProjectionModel");
    fs::write(&path, serde_json::to_vec(&index).unwrap()).unwrap();
    assert!(inventory(&package.0, true)
        .err()
        .unwrap()
        .contains("custom repository code"));
}

#[test]
fn audioldm_requires_vocoder_weights() {
    let package = TestPackage::audio();
    fs::remove_file(
        package
            .0
            .join("vocoder/diffusion_pytorch_model.safetensors"),
    )
    .unwrap();
    assert!(inventory(&package.0, true)
        .err()
        .unwrap()
        .contains("Missing safetensors weights for vocoder"));
}

impl Drop for TestPackage {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap();
    }
}

#[test]
fn a_complete_folder_can_be_reviewed_without_guessing_a_shared_pipeline_variant() {
    let package = TestPackage::new();
    let inspection = inspect(&package.0).unwrap();
    assert!(inspection.can_import);
    assert_eq!(inspection.detected_architecture, None);
    assert_eq!(inspection.review_token.len(), 64);
    assert!(inspection.byte_size > 0);
    assert_eq!(inspection.tensor_count, 1);
}

#[test]
fn sana_training_export_has_a_canonical_import_architecture() {
    let package = TestPackage::new();
    let path = package.0.join("model_index.json");
    let mut index: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    index["_class_name"] = json!("SanaPipeline");
    index["transformer"][1] = json!("SanaTransformer2DModel");
    fs::write(path, serde_json::to_vec(&index).unwrap()).unwrap();
    let inspection = inspect(&package.0).unwrap();
    assert!(inspection.can_import);
    assert_eq!(inspection.detected_architecture.as_deref(), Some("sana"));
}

#[test]
fn sd3_training_export_has_a_canonical_import_architecture() {
    let package = TestPackage::new();
    let path = package.0.join("model_index.json");
    let mut index: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    index["_class_name"] = json!("StableDiffusion3Pipeline");
    index["transformer"][1] = json!("SD3Transformer2DModel");
    fs::write(path, serde_json::to_vec(&index).unwrap()).unwrap();
    let inspection = inspect(&package.0).unwrap();
    assert!(inspection.can_import);
    assert_eq!(
        inspection.detected_architecture.as_deref(),
        Some("stable-diffusion-3")
    );
}

#[test]
fn flux_training_exports_detect_guidance_variants_and_reject_mismatched_imports() {
    for (guidance, architecture, other) in [
        (true, "flux-1-dev", "flux-1-schnell"),
        (false, "flux-1-schnell", "flux-1-dev"),
    ] {
        let package = TestPackage::new();
        let path = package.0.join("model_index.json");
        let mut index: serde_json::Value =
            serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        index["_class_name"] = json!("FluxPipeline");
        index["transformer"][1] = json!("FluxTransformer2DModel");
        fs::write(path, serde_json::to_vec(&index).unwrap()).unwrap();
        fs::write(
            package.0.join("transformer/config.json"),
            serde_json::to_vec(&json!({"guidance_embeds": guidance})).unwrap(),
        )
        .unwrap();
        let inspection = inspect(&package.0).unwrap();
        assert_eq!(
            inspection.detected_architecture.as_deref(),
            Some(architecture)
        );
        let paths = super::MediaRuntimePaths {
            _storage_lease: None,
            database: package.0.join("media.sqlite3"),
            blobs: package.0.join("blobs"),
        };
        let request = super::ImportMediaLocalModelRequest {
            source_path: package.0.to_str().unwrap().to_string(),
            review_token: inspection.review_token,
            display_name: "Trained Flux".into(),
            architecture: other.into(),
            source_url: None,
            license_name: None,
            commercial_use: None,
            accept_license: true,
        };
        assert!(super::import_reviewed(&paths, &request)
            .err()
            .unwrap()
            .contains("does not match"));
        assert!(!paths.database.exists());
        fs::write(package.0.join("transformer/config.json"), "{}").unwrap();
        assert!(inspect(&package.0)
            .err()
            .unwrap()
            .contains("guidance_embeds"));
    }
}

#[test]
fn incomplete_shards_and_truncated_weights_are_rejected() {
    let package = TestPackage::new();
    fs::write(
        package.0.join("transformer/model.safetensors.index.json"),
        serde_json::to_vec(&json!({"weight_map": {"weight": "missing.safetensors"}})).unwrap(),
    )
    .unwrap();
    assert!(inventory(&package.0, true)
        .err()
        .unwrap()
        .contains("Missing or unsafe weight shard"));
    fs::remove_file(package.0.join("transformer/model.safetensors.index.json")).unwrap();
    fs::write(
        package
            .0
            .join("transformer/diffusion_pytorch_model.safetensors"),
        [0_u8; 16],
    )
    .unwrap();
    assert!(inventory(&package.0, true).is_err());
}

#[test]
fn krea_packages_distinguish_raw_and_turbo_and_reject_incorrect_import_types() {
    for (distilled, architecture, mismatch) in [
        (false, "krea-2-raw", "krea-2-turbo"),
        (true, "krea-2-turbo", "krea-2-raw"),
    ] {
        let package = TestPackage::new();
        let index = json!({
            "_class_name": "Krea2Pipeline", "is_distilled": distilled,
            "transformer": ["diffusers", "Krea2Transformer2DModel"]
        });
        fs::write(
            package.0.join("model_index.json"),
            serde_json::to_vec(&index).unwrap(),
        )
        .unwrap();
        let inspection = inspect(&package.0).unwrap();
        assert_eq!(
            inspection.detected_architecture.as_deref(),
            Some(architecture)
        );
        let paths = super::MediaRuntimePaths {
            _storage_lease: None,
            database: package.0.join("media.sqlite3"),
            blobs: package.0.join("blobs"),
        };
        let request = super::ImportMediaLocalModelRequest {
            source_path: inspection.source_path,
            review_token: inspection.review_token,
            display_name: "KREA fixture".to_string(),
            architecture: mismatch.to_string(),
            source_url: None,
            license_name: None,
            commercial_use: None,
            accept_license: true,
        };
        assert!(super::import_reviewed(&paths, &request)
            .err()
            .unwrap()
            .contains("does not match"));
        assert!(!paths.database.exists());
        for invalid in [json!(null), json!("false")] {
            let mut invalid_index = index.clone();
            invalid_index["is_distilled"] = invalid;
            fs::write(
                package.0.join("model_index.json"),
                serde_json::to_vec(&invalid_index).unwrap(),
            )
            .unwrap();
            assert!(inspect(&package.0).err().unwrap().contains("is_distilled"));
        }
    }
}

#[test]
fn executable_files_and_external_shard_paths_are_rejected() {
    let package = TestPackage::new();
    fs::write(package.0.join("modeling.py"), "pass").unwrap();
    assert!(inventory(&package.0, true)
        .err()
        .unwrap()
        .contains("executable or unsupported"));
    fs::remove_file(package.0.join("modeling.py")).unwrap();
    fs::write(
        package.0.join("transformer/model.safetensors.index.json"),
        serde_json::to_vec(&json!({"weight_map": {"weight": "../outside.safetensors"}})).unwrap(),
    )
    .unwrap();
    assert!(inventory(&package.0, true).is_err());
}

#[test]
fn a_changed_folder_invalidates_the_review_token() {
    let package = TestPackage::new();
    let previous = inspect(&package.0).unwrap();
    fs::write(package.0.join("README.md"), "Model details").unwrap();
    let current = inspect(&package.0).unwrap();
    assert_ne!(previous.review_token, current.review_token);
}

#[test]
fn a_reviewed_package_is_published_registered_and_checked_on_reimport() {
    let source = TestPackage::new();
    let workspace = TestPackage::new();
    let paths = super::MediaRuntimePaths {
        _storage_lease: None,
        database: workspace.0.join("media.sqlite3"),
        blobs: workspace.0.join("blobs"),
    };
    super::database::initialize(&paths).unwrap();
    let inspection = inspect(&source.0).unwrap();
    let request = super::ImportMediaLocalModelRequest {
        source_path: source.0.to_str().unwrap().to_string(),
        review_token: inspection.review_token,
        display_name: "Test Z-Image Turbo".to_string(),
        architecture: "z-image-turbo".to_string(),
        source_url: None,
        license_name: None,
        commercial_use: None,
        accept_license: true,
    };
    let result = super::import_reviewed(&paths, &request).unwrap();
    assert!(!result.already_installed);
    let connection = super::database::open(&paths).unwrap();
    let (package_type, minimum_vram, relative_path): (String, Option<f64>, String) = connection.query_row(
        "SELECT m.package_type, m.min_vram_gb, i.relative_path FROM media_models m JOIN media_model_installations i ON m.id = i.model_id WHERE m.id = ?1",
        [&result.model_id], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?))
    ).unwrap();
    assert_eq!(package_type, "diffusers");
    assert_eq!(minimum_vram, None);
    drop(connection);
    let staging = paths.models_root().unwrap().join("staging");
    fs::remove_dir(&staging).unwrap();
    fs::write(&staging, "Staging is unavailable").unwrap();
    assert!(
        super::import_reviewed(&paths, &request)
            .unwrap()
            .already_installed
    );
    let published = paths
        .models_root()
        .unwrap()
        .join(relative_path)
        .join("transformer/diffusion_pytorch_model.safetensors");
    let mut data = fs::read(&published).unwrap();
    *data.last_mut().unwrap() ^= 1;
    fs::write(published, data).unwrap();
    assert!(super::import_reviewed(&paths, &request)
        .err()
        .unwrap()
        .contains("failed verification"));
}

#[test]
fn trained_z_image_packages_preserve_the_variant_and_reject_another_variant() {
    for architecture in ["z-image", "z-image-turbo"] {
        let package = TestPackage::new();
        let index_path = package.0.join("model_index.json");
        let mut index: serde_json::Value =
            serde_json::from_slice(&fs::read(&index_path).unwrap()).unwrap();
        index["_machdoch_training_architecture"] = serde_json::Value::String(architecture.into());
        fs::write(&index_path, serde_json::to_vec(&index).unwrap()).unwrap();
        let inspection = inspect(&package.0).unwrap();
        assert_eq!(
            inspection.detected_architecture.as_deref(),
            Some(architecture)
        );
        let paths = super::MediaRuntimePaths {
            _storage_lease: None,
            database: package.0.join("store/media.sqlite3"),
            blobs: package.0.join("store/blobs"),
        };
        let request = super::ImportMediaLocalModelRequest {
            source_path: inspection.source_path,
            review_token: inspection.review_token,
            display_name: "Z-Image trained model".into(),
            architecture: if architecture == "z-image" {
                "z-image-turbo"
            } else {
                "z-image"
            }
            .into(),
            source_url: None,
            license_name: None,
            commercial_use: None,
            accept_license: true,
        };
        assert!(super::import_reviewed(&paths, &request)
            .unwrap_err()
            .contains("trained model"));
        index["_machdoch_training_architecture"] = serde_json::Value::String("flux-1".into());
        fs::write(&index_path, serde_json::to_vec(&index).unwrap()).unwrap();
        assert!(inspect(&package.0)
            .unwrap_err()
            .contains("training architecture"));
    }
}

#[test]
fn cogvideo_packages_identify_temporal_patches_and_conditioning_channels() {
    for architecture in ["cogvideox-2b", "cogvideox-1.5-5b", "cogvideox-1.5-5b-i2v"] {
        let package = TestPackage::new();
        let image_conditioned = architecture.ends_with("-i2v");
        let version_15 = architecture != "cogvideox-2b";
        fs::create_dir(package.0.join("vae")).unwrap();
        fs::write(
            package.0.join("vae/config.json"),
            serde_json::to_vec(&json!({"latent_channels": 16})).unwrap(),
        )
        .unwrap();
        let index = json!({"_class_name": if image_conditioned { "CogVideoXImageToVideoPipeline" } else { "CogVideoXPipeline" },
            "_machdoch_training_architecture": architecture, "transformer": ["diffusers", "CogVideoXTransformer3DModel"]});
        fs::write(
            package.0.join("model_index.json"),
            serde_json::to_vec(&index).unwrap(),
        )
        .unwrap();
        let config = json!({"in_channels": if image_conditioned { 32 } else { 16 },
            "patch_size_t": if version_15 { Some(2) } else { None }, "use_rotary_positional_embeddings": version_15});
        fs::write(
            package.0.join("transformer/config.json"),
            serde_json::to_vec(&config).unwrap(),
        )
        .unwrap();
        assert_eq!(
            inspect(&package.0)
                .unwrap()
                .detected_architecture
                .as_deref(),
            Some(architecture)
        );
        let mut wrong_marker = index.clone();
        wrong_marker["_machdoch_training_architecture"] = json!("stable-diffusion-xl");
        fs::write(
            package.0.join("model_index.json"),
            serde_json::to_vec(&wrong_marker).unwrap(),
        )
        .unwrap();
        assert!(inspect(&package.0)
            .unwrap_err()
            .contains("training architecture"));
        fs::write(
            package.0.join("model_index.json"),
            serde_json::to_vec(&index).unwrap(),
        )
        .unwrap();
        let mut wrong_channels = config;
        wrong_channels["in_channels"] = json!(64);
        fs::write(
            package.0.join("transformer/config.json"),
            serde_json::to_vec(&wrong_channels).unwrap(),
        )
        .unwrap();
        assert!(inspect(&package.0).unwrap_err().contains("channels"));
    }
}

fn verify_training_export(
    paths: &super::MediaRuntimePaths,
    source: &Path,
    architecture: &str,
) -> serde_json::Value {
    let inspection = inspect(source).unwrap();
    assert_eq!(
        inspection
            .detected_architecture
            .as_deref()
            .map(super::super::model_import::pipeline_architecture),
        Some(super::super::model_import::pipeline_architecture(
            &architecture
        ))
    );
    assert!(inspection.byte_size > 0);
    assert!(inspection.tensor_count > 0);
    let request = super::ImportMediaLocalModelRequest {
        source_path: inspection.source_path,
        review_token: inspection.review_token,
        display_name: format!("{architecture} finetune verification"),
        architecture: architecture.into(),
        source_url: None,
        license_name: None,
        commercial_use: None,
        accept_license: true,
    };
    let imported = super::import_reviewed(paths, &request).unwrap();
    assert!(!imported.already_installed);
    assert_eq!(imported.byte_size, inspection.byte_size);
    let managed =
        super::super::provider_local_diffusers::installed_model(paths, &imported.model_id).unwrap();
    assert_eq!(managed.architecture, architecture);
    assert_eq!(managed.package_kind, "diffusers-directory");
    assert_eq!(
        inspect(&managed.path).unwrap().tensor_count,
        inspection.tensor_count
    );
    assert!(
        super::import_reviewed(paths, &request)
            .unwrap()
            .already_installed
    );
    println!(
        "Verified {} bytes, {} tensors, managed model {}",
        imported.byte_size, inspection.tensor_count, imported.model_id
    );
    serde_json::json!({"architecture": architecture, "byteSize": imported.byte_size,
                      "tensorCount": inspection.tensor_count, "model": {"id": managed.id,
                          "architecture": managed.architecture, "packageKind": managed.package_kind,
                          "path": managed.path, "configPath": managed.config_path,
                          "revision": managed.revision, "digest": managed.digest}})
}

#[test]
#[ignore]
fn full_size_training_export_is_imported_verified_and_resolved() {
    let source = PathBuf::from(
        std::env::var("MACHDOCH_TRAINING_VERIFICATION_EXPORT")
            .expect("Set the training export directory"),
    );
    let architecture = std::env::var("MACHDOCH_TRAINING_VERIFICATION_ARCHITECTURE")
        .expect("Set the trained model architecture");
    let workspace = TestPackage::new();
    let paths = super::MediaRuntimePaths {
        _storage_lease: None,
        database: workspace.0.join("media.sqlite3"),
        blobs: workspace.0.join("blobs"),
    };
    super::database::initialize(&paths).unwrap();
    let result = verify_training_export(&paths, &source, &architecture);
    assert!(result["byteSize"].as_u64().unwrap() > 1_000_000_000);
    assert!(result["tensorCount"].as_u64().unwrap() > 500);
}

#[test]
#[ignore]
fn external_training_exports_are_imported_verified_and_resolved() {
    let fixture = PathBuf::from(
        std::env::var("MACHDOCH_TRAINING_PACKAGE_FIXTURE")
            .expect("Set the training package fixture path"),
    );
    let specification: serde_json::Value =
        serde_json::from_slice(&fs::read(fixture).unwrap()).unwrap();
    let store = PathBuf::from(specification["store"].as_str().unwrap());
    fs::create_dir(&store).unwrap();
    let paths = super::MediaRuntimePaths {
        _storage_lease: None,
        database: store.join("media.sqlite3"),
        blobs: store.join("blobs"),
    };
    super::database::initialize(&paths).unwrap();
    let exports = specification["exports"].as_array().unwrap();
    assert!(!exports.is_empty());
    let results = exports
        .iter()
        .map(|export| {
            verify_training_export(
                &paths,
                Path::new(export["path"].as_str().unwrap()),
                export["architecture"].as_str().unwrap(),
            )
        })
        .collect::<Vec<_>>();
    fs::write(
        store.join("results.json"),
        serde_json::to_vec_pretty(&results).unwrap(),
    )
    .unwrap();
}
