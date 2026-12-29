use super::*;

#[tauri::command]
pub(crate) async fn media_install_workflow_model(
    kind: String,
) -> MediaCommandResult<String> {
    let result = async {
        if native_upscale::is_native_model(&kind) {
            return native_upscale::install(&kind).await;
        }
        if !matches!(
            kind.as_str(),
            "prompt"
                | "segment"
                | "upscale"
                | "vision"
                | "upscale-span"
                | "lip-sync"
                | "upscale-swinir"
        ) {
            return Err("Choose a model to download".to_string());
        }
        let installed = managed_models::install_parts(
            &format!("model-workflow-{kind}"),
            &format!("models/workflow/{kind}"),
        )
        .await?;
        Ok(match kind.as_str() {
            "upscale" => installed.join("RealESRGAN_x4.pth"),
            "upscale-span" => installed.join("4x-spanx4_ch48.safetensors"),
            "upscale-swinir" => installed.join("002_lightweightSR_DIV2K_s64w8_SwinIR-S_x4.pth"),
            _ => installed,
        }
        .to_string_lossy()
        .into_owned())
    }
    .await;
    command_result("media_install_workflow_model", result)
}
