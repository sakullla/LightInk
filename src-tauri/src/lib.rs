// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/

#[cfg(all(test, windows, target_env = "msvc", lightink_windows_test_manifest))]
#[link(name = "lightink_windows_test_manifest", kind = "static")]
extern "C" {}

mod ai;
mod annotations;
mod archive;
mod asset;
mod assistant;
mod book_source;
mod book_translation;
mod cli;
// 摸鱼（书架/阅读器隐蔽）桌面能力：老板键/托盘/窗口效果/点击穿透。
// 移动端（R12）不编译整个模块，命令也不注册。
#[cfg(desktop)]
mod conceal;
mod credential_store;
mod documents;
mod export;
mod file;
mod groups;
mod identifiers;
mod library;
mod locale;
mod managed;
mod opds;
mod reader_aid;
mod recents;
mod remote;
mod snapshot;
mod sync;
mod tags;
mod updater;
mod webdav;
mod webdav_source;
mod window_chrome;
mod zh_t2s;

use tauri_plugin_opener::OpenerExt;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // 首实例启动时的命令行/关联文件参数（如 `lightink note.md` 或双击 .md）。
    // 相对路径按首实例进程 cwd 解析（首实例 cwd 即 shell cwd）。
    //
    // 注意：macOS 上 Finder 双击/「打开」走 Apple Event → RunEvent::Opened，
    // 不会可靠地出现在 argv；argv 解析主要服务 Windows / Linux 与 CLI。
    let first_file = cli::resolve_file_arg(&std::env::args().collect::<Vec<_>>(), None);

    let builder = tauri::Builder::default();
    // 单实例（桌面）：第二实例启动时把 argv 解析出的文件写入待打开槽并发出
    // `open-file` 信号，由前端取出开新标签，避免出现第二个窗口。
    // 回调把文件始终先落入 PendingFile 槽，转发/前端就绪失败时亦可经
    // take_pending_file 回退打开，不丢文件。
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
        // 相对路径必须按第二实例转发的 cwd 解析（首/第二实例 cwd 通常不同），
        // 否则 read_file 取错目录静默失败、文件被丢。
        // Linux 桌面可能传 file:// URL（MimeType + %U），resolve_file_arg 会归一。
        if let Some(path) = cli::resolve_file_arg(&args, Some(&cwd)) {
            cli::enqueue_pending_file(app, path);
        }
    }));
    // R2 老板键全局快捷键：仅桌面注册（插件自身在移动端为空实现之外的目标
    // 上不编译，这里显式 cfg 保持与命令注册同口径）。
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init());
    #[cfg(desktop)]
    let builder = builder.manage(conceal::ConcealState::default());
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(cli::PendingFile(std::sync::Mutex::new(first_file)))
        .manage(remote::RemoteState::default())
        .manage(book_source::BookSourceState::default())
        .manage(archive::ArchiveState::default())
        .manage(webdav::WebDavState::default())
        .manage(sync::SyncTaskState::default())
        // 安装移动端凭据 base dir（D5）；desktop 上 init_mobile_store 为 no-op，
        // 无条件调用即可保持桌面行为不变且无警告。
        .setup(|app| {
            credential_store::init_mobile_store(app.handle());
            #[cfg(windows)]
            window_chrome::install_main_window_work_area(app);
            // R9 等待取消最大化的 Resized 唤醒通道 + R14 托盘创建与状态首发。
            #[cfg(desktop)]
            conceal::setup_desktop(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            file::read_file,
            file::read_file_bytes,
            file::reader_file_size,
            file::write_file,
            file::stat_file,
            snapshot::write_snapshot,
            snapshot::clear_snapshot,
            snapshot::read_stale_snapshot,
            snapshot::list_untitled_drafts,
            asset::save_asset,
            asset::save_document_as,
            asset::import_image_asset,
            documents::managed_document_join,
            documents::managed_document_read,
            documents::managed_document_list,
            documents::managed_document_create_version,
            documents::managed_document_list_versions,
            documents::managed_document_read_version,
            documents::managed_document_save_draft,
            documents::managed_document_list_drafts,
            documents::managed_document_read_draft,
            documents::managed_document_delete_draft,
            export::read_image_base64,
            export::print_webview_to_pdf,
            cli::take_pending_file,
            recents::list_recents,
            recents::add_recent,
            recents::remove_recent,
            recents::clear_recents,
            library::library_list_sources,
            library::library_upsert_source,
            library::library_remove_source,
            library::library_list_items,
            library::library_list_acquisition_links,
            library::library_upsert_item,
            library::library_update_comic_metadata,
            library::library_set_offline_pinned,
            library::library_remove_item,
            library::library_clear_cache,
            library::library_set_cache_limit,
            library::library_cache_stats,
            groups::library_list_groups,
            groups::library_create_group,
            groups::library_update_group,
            groups::library_move_group,
            groups::library_delete_group,
            groups::library_list_group_memberships,
            groups::library_set_group_member,
            groups::library_set_item_groups,
            tags::library_list_tags,
            tags::library_list_tag_memberships,
            tags::library_create_tag,
            tags::library_rename_tag,
            tags::library_delete_tag,
            tags::library_set_item_tags,
            book_source::book_source_list,
            book_source::book_source_upsert,
            book_source::book_source_remove,
            book_source::book_source_set_enabled,
            book_source::book_source_import,
            book_source::book_source_export,
            book_source::book_source_self_check,
            book_source::book_source_builtins,
            book_source::book_source_search,
            book_source::book_source_fetch,
            book_source::book_source_chapters,
            book_source::book_source_chapter_text,
            managed::library_import_managed_book,
            managed::library_preview_managed_migration,
            managed::library_apply_managed_migration,
            managed::library_materialize_item,
            managed::book_download_job_create,
            managed::book_download_job_get,
            managed::book_download_chapter_fetch,
            managed::book_download_finalize,
            managed::book_download_job_remove,
            remote::remote_open,
            remote::remote_info,
            remote::remote_read_range,
            remote::remote_close,
            remote::remote_cancel,
            remote::remote_store_credential,
            remote::remote_forget_credential,
            reader_aid::reader_wiktionary_lookup,
            ai::ai_get_config,
            ai::ai_save_config,
            ai::ai_store_key,
            ai::ai_forget_key,
            ai::ai_configured,
            ai::ai_test_connection,
            ai::ai_translate_selection,
            ai::ai_chat_stream,
            assistant::assistant_read_history,
            assistant::assistant_write_history,
            assistant::assistant_clear_history,
            book_translation::book_translation_read_state,
            book_translation::book_translation_write_state,
            book_translation::book_translation_read_chunk,
            book_translation::book_translation_write_chunk,
            book_translation::book_translation_clear,
            book_translation::book_translation_import_epub,
            book_translation::book_translation_translate_chunk,
            webdav::sync_get_profile,
            webdav::sync_save_profile,
            webdav::sync_test_profile,
            webdav::sync_forget_profile,
            webdav::sync_store_credential,
            sync::sync_device_id,
            sync::sync_list_records,
            sync::sync_write_record,
            sync::sync_list_conflicts,
            sync::sync_resolve_conflict,
            sync::sync_status,
            sync::sync_run,
            sync::sync_cancel,
            sync::sync_download_book,
            sync::sync_download_document,
            sync::sync_download_draft,
            archive::archive_open,
            archive::archive_open_nested,
            archive::archive_stage_nested,
            archive::archive_open_staged,
            archive::archive_discard_staged,
            archive::archive_read_entry,
            archive::archive_cancel,
            archive::archive_cancel_open,
            archive::archive_progress,
            archive::archive_close,
            opds::opds_add_source,
            opds::opds_list_sources,
            opds::opds_browse,
            opds::opds_search,
            opds::opds_remove_source,
            webdav_source::webdav_source_add,
            webdav_source::webdav_source_list,
            webdav_source::webdav_source_remove,
            webdav_source::webdav_source_test,
            webdav_source::webdav_source_browse,
            annotations::read_annotations,
            annotations::write_annotations,
            annotations::content_hash,
            snapshot::create_version,
            snapshot::list_versions,
            snapshot::read_version,
            snapshot::restore_version,
            open_in_browser,
            open_path_default,
            reveal_path_in_files,
            locale::set_app_locale,
            updater::updater_platform_info,
            updater::check_github_release_update,
            // 桌面专属：原生窗口标题栏染色。移动端无窗口标题栏概念，
            // 编译期排除注册，消除未验证调用（02 D2）。
            #[cfg(desktop)]
            window_chrome::set_window_caption_color,
            #[cfg(desktop)]
            window_chrome::set_window_outer_rounded,
            // 桌面专属：摸鱼（书架/阅读器隐蔽）命令族，与 conceal.rs 模块
            // 的 cfg(desktop) 同口径，Android/iOS 不注册（R12）。
            #[cfg(desktop)]
            conceal::conceal_register_boss_keys,
            #[cfg(desktop)]
            conceal::conceal_unregister_boss_keys,
            #[cfg(desktop)]
            conceal::conceal_set_always_on_top,
            #[cfg(desktop)]
            conceal::conceal_set_transparent,
            #[cfg(desktop)]
            conceal::conceal_set_mini_window,
            #[cfg(desktop)]
            conceal::conceal_restore_window_baseline,
            #[cfg(desktop)]
            conceal::conceal_set_click_through,
            #[cfg(desktop)]
            conceal::conceal_hide_to_tray,
            #[cfg(desktop)]
            conceal::conceal_restore_from_tray,
            #[cfg(desktop)]
            conceal::conceal_get_status,
            #[cfg(desktop)]
            conceal::conceal_remove_tray,
            #[cfg(desktop)]
            conceal::conceal_ensure_tray,
            #[cfg(desktop)]
            conceal::conceal_exit_app,
        ])
        // 用 build + run 才能接 RunEvent::Opened（macOS/iOS/Android 文件关联）。
        // Builder::run 会消费 builder 且不暴露事件循环钩子。
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            // macOS：Finder 打开关联文件 → Opened；冷启动与已运行时都可能触发。
            // 路径写入 PendingFile 槽 + emit open-file（与 single-instance 同口径）。
            #[cfg(any(target_os = "macos", target_os = "ios", target_os = "android"))]
            if let tauri::RunEvent::Opened { urls } = event {
                if let Some(path) = cli::first_supported_from_urls(urls) {
                    cli::enqueue_pending_file(app, path);
                }
            }
            // 非 Apple/Android 目标：事件循环钩子仍需接住参数，避免 unused 警告。
            #[cfg(not(any(target_os = "macos", target_os = "ios", target_os = "android")))]
            {
                let _ = (app, event);
            }
        });
}

// ── R14 链接跳转 / R3 在文件管理器中显示 ──────────────────────────────
// 经 tauri-plugin-opener 的 Rust API（OpenerExt）实现：外部链接走系统浏览器、
// 本地文件走系统默认程序、reveal 在文件管理器中定位（T8 已 invoke 此命令）。

/// 在系统默认浏览器打开外部 URL（http(s) 等）。
#[tauri::command]
fn open_in_browser(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let url = validate_external_url(&url)?;
    app.opener()
        .open_url(url.as_str(), None::<&str>)
        .map_err(|e| e.to_string())
}

fn validate_external_url(raw: &str) -> Result<url::Url, String> {
    if raw.chars().any(char::is_control) || contains_percent_encoded_control(raw) {
        return Err("external URL contains control characters".to_string());
    }
    let parsed = url::Url::parse(raw.trim()).map_err(|_| "invalid external URL".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
        return Err("unsupported external URL scheme".to_string());
    }
    Ok(parsed)
}

fn contains_percent_encoded_control(raw: &str) -> bool {
    raw.as_bytes().windows(3).any(|part| {
        if part[0] != b'%' {
            return false;
        }
        let Some(high) = (part[1] as char).to_digit(16) else {
            return false;
        };
        let Some(low) = (part[2] as char).to_digit(16) else {
            return false;
        };
        let value = (high * 16 + low) as u8;
        value <= 0x1f || value == 0x7f
    })
}

/// 以系统默认方式打开本地文件（非 .md）。
#[tauri::command]
fn open_path_default(app: tauri::AppHandle, path: String) -> Result<(), String> {
    app.opener()
        .open_path(path, None::<&str>)
        .map_err(|e| e.to_string())
}

/// 在系统文件管理器中定位该文件（R3 标签页右键「在文件管理器中显示」）。
#[tauri::command]
fn reveal_path_in_files(app: tauri::AppHandle, path: String) -> Result<(), String> {
    app.opener()
        .reveal_item_in_dir(path)
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::validate_external_url;

    #[test]
    fn main_window_can_destroy_after_close_confirmation() {
        let capability: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/default.json"))
                .expect("default capability must be valid JSON");
        let permissions = capability["permissions"]
            .as_array()
            .expect("default capability permissions must be an array");

        assert!(permissions
            .iter()
            .any(|permission| { permission.as_str() == Some("core:window:allow-destroy") }));
    }

    #[test]
    fn desktop_capability_grants_updater_and_process_only_on_desktop() {
        let capability: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/desktop.json"))
                .expect("desktop capability must be valid JSON");
        let permissions = capability["permissions"]
            .as_array()
            .expect("desktop capability permissions must be an array");
        assert!(permissions
            .iter()
            .any(|permission| permission.as_str() == Some("updater:default")));
        assert!(permissions
            .iter()
            .any(|permission| permission.as_str() == Some("process:default")));

        let platforms = capability["platforms"]
            .as_array()
            .expect("desktop capability platforms must be an array");
        let names: Vec<&str> = platforms.iter().filter_map(|v| v.as_str()).collect();
        assert!(names.contains(&"windows"));
        assert!(names.contains(&"macOS"));
        assert!(names.contains(&"linux"));
        assert!(!names.contains(&"android"));
        assert!(!names.contains(&"iOS"));
    }

    #[test]
    fn tauri_config_enables_signed_updater_artifacts_and_endpoint() {
        let config: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json"))
            .expect("tauri.conf.json must be valid JSON");
        assert_eq!(config["bundle"]["createUpdaterArtifacts"], true);
        let pubkey = config["plugins"]["updater"]["pubkey"]
            .as_str()
            .expect("updater pubkey must be configured");
        assert!(!pubkey.trim().is_empty());
        let endpoints = config["plugins"]["updater"]["endpoints"]
            .as_array()
            .expect("updater endpoints must be an array");
        assert!(endpoints.iter().any(|endpoint| {
            endpoint.as_str()
                == Some("https://github.com/sakullla/LightInk/releases/latest/download/latest.json")
        }));
    }

    #[test]
    fn accepts_only_canonical_browser_schemes() {
        assert_eq!(
            validate_external_url("HTTPS://Example.COM/path")
                .unwrap()
                .as_str(),
            "https://example.com/path"
        );
        assert!(validate_external_url("http://localhost:8080/").is_ok());
    }

    #[test]
    fn rejects_custom_encoded_and_control_character_urls() {
        for value in [
            "mailto:a@example.com",
            "javascript:alert(1)",
            "file:///tmp/a",
            "//example.com/path",
            "%68%74%74%70%73%3A%2F%2Fevil.example",
            "https://example.com/%0aheader",
            "https://example.com/path\n",
            "https://",
        ] {
            assert!(validate_external_url(value).is_err(), "accepted {value:?}");
        }
    }

    #[test]
    fn english_locale_eliminates_hardcoded_chinese_errors_across_core_modules() {
        use crate::locale::{with_test_locale, AppLocale};
        let has_han = |text: &str| text.chars().any(|c| ('\u{4e00}'..='\u{9fff}').contains(&c));

        with_test_locale(AppLocale::En, || {
            let dir = tempfile::tempdir().expect("temp dir");
            let missing = dir.path().join("does-not-exist.md");

            let file_err = crate::file::read_file_impl(&missing).unwrap_err();
            assert!(
                file_err.starts_with("Failed to read file "),
                "unexpected file error: {file_err}"
            );

            let invalid_utf8 = dir.path().join("bad-utf8.md");
            std::fs::write(&invalid_utf8, [0xff_u8, 0xfe]).expect("write invalid utf8");
            let utf8_err = crate::file::read_file_impl(&invalid_utf8).unwrap_err();
            assert!(!has_han(&utf8_err), "utf8 error had Chinese: {utf8_err}");

            let export_err =
                crate::export::read_image_base64_impl(None, dir.path(), None, "/abs.png")
                    .unwrap_err();
            assert!(
                !has_han(&export_err),
                "export error had Chinese: {export_err}"
            );

            let asset_err = crate::asset::decode_base64("abc").unwrap_err();
            assert!(!has_han(&asset_err), "asset error had Chinese: {asset_err}");

            let snap_err =
                crate::snapshot::read_version_impl(dir.path(), "note.md", "999").unwrap_err();
            assert!(
                snap_err.starts_with("Failed to read version "),
                "unexpected snapshot error: {snap_err}"
            );

            let updater_err = crate::updater::is_newer_version("0.3.11", "bad").unwrap_err();
            assert!(
                !has_han(&updater_err),
                "updater error had Chinese: {updater_err}"
            );
        });
    }
}
