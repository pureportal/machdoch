#![recursion_limit = "256"]

mod agent_cli;
mod ai_kit;
mod app_control;
mod app_update;
mod atomic_file;
mod billing;
mod cli_settings_bridge;
mod cloud_runners;
mod cloud_workspaces;
mod cooperative_file_lock;
mod desktop_shell;
mod desktop_task;
#[cfg(any(machdoch_embedded_runtime, test))]
mod embedded_browser_runtime;
#[cfg(test)]
#[path = "../embedded_runtime_inputs.rs"]
mod embedded_runtime_inputs;
mod ffmpeg;
mod fleet;
mod fleet_control;
mod fleet_operations;
mod gguf;
mod idle_shutdown;
mod inference;
mod install;
mod launcher;
mod media;
mod runtime_contract_generated;
mod runtime_snapshot;
mod semantic_search;
mod scheduler_activity;
mod settings_transfer;
mod shared_cli;
mod shell_state;
mod sleep_inhibition;
mod speech;
mod speech_error;
mod speech_remote;
mod storage_space;
#[cfg(test)]
mod test_deadline;
#[cfg(test)]
mod test_directory;
mod tls;
mod ui_control;
mod ui_operation;
mod user_activity;
mod voice;
mod workspace_git;
mod workspace_run;
mod workspace_storage;
mod workspace_tools;
mod workspace_watch;

use tauri::Manager as _;

const DEVELOPMENT_APP_IDENTIFIER_SUFFIX: &str = ".dev";
const PRODUCTION_APP_TITLE: &str = "machdoch";
const DEVELOPMENT_APP_TITLE: &str = "machdoch Developer";

fn app_identifier(identifier: &str, is_development: bool) -> String {
    if is_development && !identifier.ends_with(DEVELOPMENT_APP_IDENTIFIER_SUFFIX) {
        format!("{identifier}{DEVELOPMENT_APP_IDENTIFIER_SUFFIX}")
    } else {
        identifier.to_string()
    }
}

fn app_title(is_development: bool) -> &'static str {
    if is_development {
        DEVELOPMENT_APP_TITLE
    } else {
        PRODUCTION_APP_TITLE
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tls::prefer_post_quantum_key_exchange();
    if std::env::args().nth(1).as_deref()
        == Some(desktop_task::ralph_host_recovery::watcher::WATCHER_ARGUMENT)
    {
        if let Err(error) = desktop_task::ralph_host_recovery::watcher::run() {
            eprintln!("{error}");
            std::process::exit(1);
        }
        return;
    }
    if std::env::args().nth(1).as_deref() == Some("--fleet-media-worker") {
        if let Err(error) = media::fleet_worker::run() {
            eprintln!("{error}");
            std::process::exit(1);
        }
        return;
    }
    desktop_shell::hide_console_window_for_background_ui_launch();

    match ui_control::try_run_ui_control_bridge_from_args() {
        Ok(true) => {
            return;
        }
        Ok(false) => {}
        Err(error) => {
            eprintln!("{error}");
            std::process::exit(1);
        }
    }

    let launch_context = match launcher::resolve_launch_action() {
        Ok(launcher::LaunchAction::Ui(launch_context)) => launch_context,
        Ok(launcher::LaunchAction::Cli(args)) => match launcher::run_cli(&args) {
            Ok(exit_code) => std::process::exit(exit_code),
            Err(error) => {
                eprintln!("machdoch: {error}");
                std::process::exit(1);
            }
        },
        Err(error) => {
            eprintln!("machdoch: {error}");
            std::process::exit(1);
        }
    };

    #[cfg(target_os = "windows")]
    if let Err(error) = desktop_shell::complete_path_from_logon_environment() {
        eprintln!("Failed to restore the Windows logon PATH: {error}");
    }

    match desktop_shell::relaunch_as_administrator_if_configured() {
        Ok(true) => {
            return;
        }
        Ok(false) => {}
        Err(error) => {
            eprintln!("Failed to restart machdoch as administrator: {error}");
        }
    }

    let builder = tauri::Builder::default();

    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
        if let Err(error) = desktop_shell::handle_secondary_instance(app, args) {
            eprintln!("Failed to handle file-manager invocation: {error}");
        }
    }));

    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_deep_link::init());

    #[cfg(debug_assertions)]
    let builder = builder.plugin(
        tauri_plugin_mcp_bridge::Builder::new()
            .bind_address("127.0.0.1")
            .build(),
    );

    #[cfg(feature = "steam")]
    let builder = match billing::steam_plugin() {
        Ok(plugin) => builder.plugin(plugin),
        Err(error) => {
            eprintln!("{error}");
            builder
        }
    };

    let mut context = tauri::generate_context!();

    {
        let is_development = cfg!(debug_assertions);
        let config = context.config_mut();

        // Tauri's single-instance plugin keys its process lock from this identifier.
        // Keep debug and installed release builds independent so both can run at once.
        let identifier = config.identifier.clone();
        config.identifier = app_identifier(&identifier, is_development);

        if let Some(main_window) = config
            .app
            .windows
            .iter_mut()
            .find(|window| window.label == desktop_shell::MAIN_WINDOW_LABEL)
        {
            main_window.title = app_title(is_development).to_string();
        }
    }

    builder
        .manage(app_control::AppControlState::default())
        .manage(app_update::AppUpdateState::default())
        .manage(cloud_runners::CloudRunnerState::default())
        .manage(desktop_task::DesktopTaskCancelMap::default())
        .manage(desktop_shell::FileManagerInvocationState::with_initial(
            launch_context.file_manager_invocation.clone(),
        ))
        .manage(desktop_shell::DesktopLaunchId(
            desktop_shell::create_desktop_launch_id(),
        ))
        .manage(desktop_shell::QuickVoiceShortcutState::default())
        .manage(desktop_shell::display_layout::DisplayLayoutState::default())
        .manage(desktop_shell::placement::WindowPlacementState::default())
        .manage(desktop_shell::StartupState::new(launch_context.clone()))
        .manage(fleet::FleetConnectionState::default())
        .manage(fleet_control::FleetControlState::default())
        .manage(fleet_control::client_requests::FleetClientRequestState::default())
        .manage(media::MediaRuntimeState::default())
        .manage(fleet_operations::FleetOperationState::default())
        .manage(media::fleet_transfer::FleetTransferState::default())
        .manage(idle_shutdown::IdleShutdownState::default())
        .manage(shell_state::ShellStateStoreLock::default())
        .manage(sleep_inhibition::SystemSleepInhibitor::default())
        .manage(settings_transfer::SettingsFileTransferState::default())
        .manage(settings_transfer::SettingsTransferState::default())
        .manage(ui_operation::CrossWindowOperationState::default())
        .manage(runtime_snapshot::McpConfigWriteLock::default())
        .manage(workspace_run::WorkspaceRunState::default())
        .manage(desktop_task::ralph_host_recovery::RalphHostRecoveryState::default())
        .manage(workspace_tools::WorkspaceTerminalState::default())
        .manage(fleet_control::workspace_terminal::FleetWorkspaceTerminalState::default())
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                idle_shutdown::clear_window_work(window.app_handle(), window.label());
            }
            desktop_shell::handle_window_event(window, event);
        })
        .setup(move |app| {
            cli_settings_bridge::initialize(app.handle()).map_err(std::io::Error::other)?;
            install::initialize(app.handle()).map_err(std::io::Error::other)?;
            fleet_operations::initialize(app.handle());
            settings_transfer::initialize(app.handle()).map_err(std::io::Error::other)?;
            desktop_task::cleanup_stale_task_context_files();
            billing::start(app.handle());

            if let Err(error) = desktop_shell::create_tray(app.handle()) {
                eprintln!("Failed to create tray icon: {error}");
            }

            if let Err(error) = desktop_shell::sync_quick_voice_shortcut(app.handle()) {
                eprintln!("Failed to initialize the Quick Voice shortcut: {error}");
            }

            if let Err(error) = fleet_control::initialize(app.handle()) {
                eprintln!("Failed to initialize machdoch.cloud control state: {error}");
            }

            if let Err(error) = fleet::initialize(app.handle()) {
                eprintln!("Failed to initialize machdoch.cloud connection: {error}");
            }

            match media::storage::resume_pending(app.handle()) {
                Ok(false) => {
                    if let Err(error) = media::initialize_runtime(app.handle()) {
                        eprintln!("Failed to initialize Media Studio: {error}");
                    }
                }
                Ok(true) => {}
                Err(error) => eprintln!("Could not resume asset move: {error}"),
            }

            if let Err(error) = app
                .state::<workspace_run::WorkspaceRunState>()
                .initialize(app.handle())
            {
                eprintln!("Failed to initialize workspace run control: {error}");
            }

            desktop_shell::display_layout::initialize(app.handle());

            #[cfg(target_os = "windows")]
            if desktop_shell::current_process_has_administrator_rights() {
                if let Some(main_window) = app.get_webview_window(desktop_shell::MAIN_WINDOW_LABEL)
                {
                    if let Err(error) = desktop_shell::elevated_file_drop::enable(&main_window) {
                        eprintln!("Failed to enable file drops while elevated: {error}");
                    }
                }
            }

            desktop_task::ralph_host_recovery::initialize(app.handle())
                .map_err(std::io::Error::other)?;

            Ok(())
        })
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .arg(desktop_shell::AUTOSTART_LAUNCH_ARG)
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .invoke_handler(billing::gate_commands(tauri::generate_handler![
            billing::commands::billing_plan,
            billing::commands::billing_restore,
            billing::commands::billing_snapshot,
            billing::commands::billing_upgrade,
            cloud_workspaces::cloud_workspace_request,
            cloud_runners::cloud_runner_list,
            cloud_runners::cloud_runner_start,
            cloud_runners::cloud_runner_stop,
            app_update::app_update_available,
            app_update::prepare_app_update,
            app_update::finish_app_update,
            app_update::download::download_app_update,
            app_update::download::cancel_app_update_download,
            app_update::download::install_app_update,
            desktop_shell::startup::main_window_ready,
            idle_shutdown::supports_idle_shutdown,
            install::install_overview,
            install::install_start,
            install::install_pause,
            install::install_resume,
            install::install_cancel,
            install::install_verify,
            install::install_repair,
            install::install_delete,
            install::install_set_location,
            install::install_set_backend,
            install::install_finish_setup,
            install::install_license,
            inference::translate_text,
            idle_shutdown::get_shutdown_when_idle,
            idle_shutdown::set_window_pending_media_work,
            idle_shutdown::set_window_pending_chat_work,
            idle_shutdown::set_shutdown_when_idle,
            idle_shutdown::has_pending_shutdown_work,
            idle_shutdown::inspect_persisted_chat_work,
            idle_shutdown::shutdown_if_idle,
            desktop_shell::clear_webview_cache,
            desktop_shell::ensure_assistant_window,
            desktop_shell::get_desktop_launch_id,
            desktop_shell::hide_main_window_to_tray,
            desktop_shell::quit_machdoch,
            desktop_shell::reveal_main_window,
            desktop_shell::file_manager::resolve_file_manager_invocation,
            desktop_shell::sync_desktop_activity_indicator,
            desktop_shell::file_manager::take_file_manager_invocations,
            desktop_task::cancel_desktop_task,
            desktop_task::reset_desktop_task_timeout,
            desktop_task::acknowledge_recent_desktop_task_results,
            desktop_task::get_active_desktop_task_ids,
            desktop_task::get_active_desktop_tasks,
            desktop_task::get_recent_desktop_task_results,
            desktop_task::get_task_file_change_files,
            desktop_task::get_task_file_change_hunks,
            desktop_task::open_ralph_flow_in_explorer,
            desktop_task::open_workspace_path,
            desktop_task::open_workspace_file,
            desktop_task::file_preview::prepare_file_preview,
            desktop_task::local_file_links::resolve_local_file_preview_path,
            desktop_task::local_file_links::read_local_file_preview,
            desktop_task::local_file_links::reveal_local_file,
            desktop_task::read_workspace_file_preview,
            desktop_task::resolve_workspace_file_preview_path,
            desktop_task::resolve_dropped_paths,
            desktop_task::run_instruction_command,
            desktop_task::run_workspace_library_command,
            desktop_task::run_skill_command,
            desktop_task::run_mcp_app_command,
            desktop_task::run_live_voice_command,
            desktop_task::run_workspace_run_detection_command,
            desktop_task::generate_workspace_git_commit_message,
            desktop_task::run_mcp_command,
            desktop_task::run_provider_sync_command,
            desktop_task::run_ralph_command,
            desktop_task::run_scheduler_command,
            scheduler_activity::get_scheduler_activity,
            desktop_task::start_scheduler_service,
            desktop_task::run_task_interview_command,
            desktop_task::media_flow_agent::run_media_flow_agent,
            desktop_task::run_desktop_task,
            desktop_task::save_clipboard_image_attachment,
            workspace_git::discover_workspace_git_repositories,
            workspace_git::get_workspace_git_overview,
            workspace_git::get_workspace_git_repositories_status,
            workspace_git::get_workspace_git_diff,
            workspace_git::get_workspace_git_graph,
            workspace_git::get_workspace_git_commit,
            workspace_git::get_workspace_git_summary,
            workspace_git::get_workspace_git_fingerprint,
            workspace_git::get_workspace_pull_requests,
            workspace_git::run_workspace_git_action,
            workspace_git::get_workspace_git_branch_status,
            workspace_git::switch_workspace_git_branches,
            workspace_git::list_workspace_git_branches,
            workspace_git::get_workspace_git_file_history,
            workspace_git::get_workspace_git_blame,
            workspace_git::get_workspace_git_file_revision,
            workspace_git::compare_workspace_git_revisions,
            workspace_git::get_workspace_git_conflict,
            workspace_git::get_workspace_git_undo,
            workspace_git::get_workspace_pull_request_checks,
            workspace_git::get_workspace_git_call_log,
            workspace_watch::watch_workspace,
            workspace_watch::unwatch_workspace,
            workspace_watch::read_workspace_changes,
            workspace_tools::file_index::search_workspace_files,
            workspace_tools::text_search::search_workspace_text,
            workspace_tools::text_search::replace_workspace_text,
            workspace_run::get_workspace_run_configuration_document,
            workspace_run::get_workspace_run_snapshot,
            workspace_run::precheck_workspace_run_configuration_json,
            workspace_run::restart_workspace_run_configuration,
            workspace_run::save_workspace_run_configuration_document,
            workspace_run::start_workspace_run_configuration,
            workspace_run::stop_workspace_run_configuration,
            workspace_tools::files::create_workspace_entry,
            workspace_tools::file_operations::copy_workspace_entries,
            workspace_tools::file_operations::import_workspace_entries,
            workspace_tools::file_operations::delete_workspace_entries,
            workspace_tools::file_operations::read_workspace_file_range,
            workspace_tools::file_operations::upload_workspace_file,
            workspace_tools::files::list_workspace_directory,
            workspace_tools::files::read_workspace_file,
            workspace_tools::files::rename_workspace_entry,
            workspace_tools::files::save_workspace_file,
            workspace_tools::terminal::acknowledge_workspace_terminal_output,
            workspace_tools::terminal::discover_workspace_shells,
            workspace_tools::terminal::open_workspace_terminal_host,
            workspace_tools::tool_window::open_workspace_tool_window,
            workspace_tools::terminal::resize_workspace_terminal,
            workspace_tools::terminal::start_workspace_terminal,
            workspace_tools::terminal::stop_workspace_terminal,
            workspace_tools::terminal::stop_workspace_terminals,
            workspace_tools::terminal::write_workspace_terminal_binary,
            workspace_tools::terminal::write_workspace_terminal,
            media::storage::media_get_asset_storage,
            media::storage::media_move_asset_storage,
            media::storage::media_use_model_storage,
            media::storage::media_resume_asset_storage,
            media::media_cancel_run,
            media::media_analyze_image_quality,
            media::media_enqueue_fixture_run,
            media::media_generate_images,
            media::media_generate_video,
            media::refmods::media_refmod_operation,
            media::audio::media_generate_audio,
            media::splat::media_generate_splat,
            media::splat::media_read_splat,
            media::mesh::media_generate_mesh,
            media::mesh::media_read_mesh,
            media::media_generate_svg,
            media::media_execute_remote_image_edit_flow,
            media::media_enqueue_mock_remote_run,
            media::media_export_asset,
            media::media_export_flow_revision,
            media::media_get_run_detail,
            media::media_get_model_catalog,
            media::media_discover_workspace_models,
            media::media_get_flow,
            media::model_downloads::media_plan_model_install,
            media::model_downloads::media_start_model_install,
            media::model_downloads::media_cancel_model_install,
            media::model_downloads::media_list_model_installs,
            media::media_plan_model_removal,
            media::media_remove_model,
            media::media_initialize_runtime,
            media::media_refresh_local_diffusers_runtime,
            media::runtime_setup::media_start_runtime_setup,
            media::runtime_setup::media_get_runtime_setup,
            media::media_import_asset,
            media::media_create_pose_map,
            media::media_read_pose_scene,
            media::media_write_pose_scene,
            media::media_install_pose_control,
            media::media_import_image_url,
            media::media_inspect_hardware,
            media::media_inspect_flow_import,
            media::media_import_flow,
            media::media_inspect_local_model,
            media::media_import_local_model,
            media::media_inspect_model_addon,
            media::media_inspect_training_samples,
            media::media_submit_training,
            media::media_get_training_status,
            media::media_cancel_training,
            media::media_resume_training,
            media::media_finish_training,
            media::media_inspect_civitai_model_addon,
            media::civitai_commands::media_search_civitai,
            media::civitai_commands::media_civitai_options,
            media::civitai_commands::media_get_civitai_model,
            media::civitai_commands::media_inspect_civitai_file,
            media::civitai_commands::media_civitai_storage,
            media::civitai_commands::media_connect_civitai,
            media::civitai_commands::media_civitai_connection,
            media::civitai_commands::media_download_civitai_resource,
            media::civitai_commands::media_cancel_civitai_download,
            media::media_import_model_addon,
            media::media_update_model_resource,
            media::media_plan_model_addon_removal,
            media::media_remove_model_addon,
            media::media_list_assets,
            media::media_list_asset_page,
            media::asset_search::media_semantic_search,
            media::media_list_flows,
            media::media_set_asset_tags,
            media::media_auto_tag_asset,
            media::media_plan_asset_deletion,
            media::media_delete_asset,
            media::media_execute_local_image_flow,
            media::workflow::media_execute_workflow,
            media::workflow_models::media_install_workflow_model,
            media::media_list_runs,
            media::media_list_run_page,
            media::media_save_flow_revision,
            media::media_read_asset_preview,
            media::media_read_quality_report,
            media::media_retry_fixture_run,
            media::media_resolve_human_review,
            media::media_resolve_provider_review,
            media::media_wake_provider_reconciliation,
            media::media_transform_image,
            fleet::enroll_cloud_server,
            fleet::sign_in_cloud_server,
            fleet::cancel_cloud_sign_in,
            fleet::default_cloud_client_name,
            fleet::get_fleet_connection_status,
            fleet::get_fleet_managed_settings,
            fleet::export_fleet_local_settings,
            fleet::capture_fleet_enrollment_settings,
            fleet::fleet_enrollment_capture_required,
            fleet::report_fleet_managed_settings_applied,
            fleet::report_fleet_managed_settings_failure,
            fleet::get_fleet_settings_snapshot_status,
            fleet::upload_fleet_settings_snapshot,
            fleet::propose_fleet_setting,
            fleet::reset_cloud_server_connection,
            fleet::reconnect_cloud_server,
            fleet::synchronize_fleet_managed_prompts,
            fleet_control::client_requests::complete_fleet_client_request,
            app_control::attach_app_control,
            app_control::detach_app_control,
            app_control::complete_app_control_request,
            fleet_control::get_pending_fleet_control_commands,
            fleet_control::acknowledge_fleet_control_command,
            fleet_control::update_fleet_control_shell_snapshot,
            shell_state::compare_and_swap_shell_state,
            shell_state::compare_and_swap_shell_state_patch,
            shell_state::load_shell_state_revision,
            shell_state::load_shell_state_snapshot,
            settings_transfer::approve_settings_transfer,
            settings_transfer::cancel_encrypted_settings_file_import,
            settings_transfer::commit_encrypted_settings_file_import,
            settings_transfer::confirm_settings_transfer_pairing,
            settings_transfer::connect_settings_transfer,
            settings_transfer::export_encrypted_settings_file,
            settings_transfer::get_settings_transfer_catalog,
            settings_transfer::get_settings_transfer_status,
            settings_transfer::inspect_encrypted_settings_file,
            settings_transfer::start_settings_receive,
            settings_transfer::start_settings_transfer,
            settings_transfer::stop_settings_transfer,
            ui_operation::begin_cross_window_operation,
            ui_operation::complete_cross_window_operation,
            ui_operation::release_cross_window_operation,
            runtime_snapshot::get_user_desktop_settings,
            runtime_snapshot::get_user_agent_limits_settings,
            runtime_snapshot::get_user_workspace_run_settings,
            runtime_snapshot::get_global_provider_availability,
            runtime_snapshot::get_provider_model_catalog,
            runtime_snapshot::get_user_memory_settings,
            runtime_snapshot::get_workspace_memory_entries,
            runtime_snapshot::get_workspace_reasoning_bank_lessons,
            runtime_snapshot::get_user_mcp_config_document,
            runtime_snapshot::get_user_provider_api_keys,
            runtime_snapshot::release_fleet_managed_api_keys,
            runtime_snapshot::delete_user_provider_api_key,
            runtime_snapshot::get_user_internal_task_model_settings,
            runtime_snapshot::get_user_review_model_settings,
            runtime_snapshot::get_user_speech_to_text_settings,
            runtime_snapshot::get_user_voice_settings,
            runtime_snapshot::get_user_web_search_settings,
            runtime_snapshot::get_workspace_mcp_config_document,
            runtime_snapshot::get_runtime_snapshot,
            runtime_snapshot::save_user_desktop_settings,
            runtime_snapshot::get_user_answer_language,
            runtime_snapshot::save_user_answer_language,
            runtime_snapshot::save_user_agent_limits_settings,
            runtime_snapshot::save_user_workspace_run_settings,
            runtime_snapshot::save_user_global_memory_enabled,
            runtime_snapshot::save_user_workspace_memory_default_enabled,
            runtime_snapshot::forget_user_global_memory_entry,
            runtime_snapshot::forget_workspace_memory,
            runtime_snapshot::save_user_mcp_config_document,
            runtime_snapshot::save_user_provider_api_key,
            runtime_snapshot::save_user_internal_task_model_settings,
            runtime_snapshot::save_user_review_model_settings,
            runtime_snapshot::save_user_speech_to_text_active_provider,
            runtime_snapshot::save_user_speech_to_text_input_device,
            runtime_snapshot::save_user_speech_to_text_key_terms,
            runtime_snapshot::save_user_speech_to_text_context,
            runtime_snapshot::save_user_speech_to_text_processing,
            runtime_snapshot::save_user_voice_active_provider,
            runtime_snapshot::save_user_web_search_active_provider,
            runtime_snapshot::save_user_web_search_api_key,
            runtime_snapshot::delete_user_web_search_api_key,
            runtime_snapshot::save_workspace_default_mode,
            runtime_snapshot::save_workspace_memory_override,
            runtime_snapshot::save_workspace_adaptive_controller_override,
            runtime_snapshot::save_workspace_reasoning_bank_enabled,
            runtime_snapshot::save_workspace_auto_gitignore,
            runtime_snapshot::save_workspace_git_fsmonitor,
            runtime_snapshot::save_workspace_release_stage,
            runtime_snapshot::save_workspace_reasoning_mode,
            runtime_snapshot::save_workspace_context_window,
            runtime_snapshot::save_workspace_reasoning_execution_mode,
            runtime_snapshot::save_workspace_mcp_config_document,
            speech::speech_execute,
            voice::transcribe_user_speech_audio,
            voice::begin_user_speech_transcription,
            voice::cancel_user_speech_transcription,
        ]))
        .build(context)
        .expect("error while building machdoch desktop shell")
        .run(|app, event| {
            if let tauri::RunEvent::ExitRequested { api, .. } = &event {
                if let Err(error) = app
                    .state::<desktop_task::ralph_host_recovery::RalphHostRecoveryState>()
                    .shutdown()
                {
                    api.prevent_exit();
                    eprintln!("Failed to stop Ralph recovery before desktop shutdown: {error}");
                }
            }
            if matches!(event, tauri::RunEvent::Exit) {
                desktop_shell::placement::save(app);
                app.state::<fleet::FleetConnectionState>().shutdown();
                app.state::<cloud_runners::CloudRunnerState>().shutdown();
                inference::chat_server::release();
                media::model_memory::shutdown();
                app.state::<desktop_shell::display_layout::DisplayLayoutState>()
                    .shutdown();
                app.state::<workspace_run::WorkspaceRunState>().shutdown();
                app.state::<sleep_inhibition::SystemSleepInhibitor>()
                    .shutdown();
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn app_identifier_separates_development_builds_only() {
        let production_identifier = "com.machdoch.desktop";
        let development_identifier = app_identifier(production_identifier, true);

        assert_eq!(development_identifier, "com.machdoch.desktop.dev");
        assert_ne!(development_identifier, production_identifier);
        assert_eq!(
            app_identifier(&development_identifier, true),
            development_identifier
        );
        assert_eq!(
            app_identifier(production_identifier, false),
            production_identifier
        );
    }

    #[test]
    fn app_title_marks_development_builds_only() {
        assert_eq!(app_title(true), "machdoch Developer");
        assert_eq!(app_title(false), "machdoch");
    }
}
