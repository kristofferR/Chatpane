/// Every command in `generate_handler!`. Declaring them gives each an
/// `allow-<command>` permission and makes Tauri check all of them against the
/// capabilities, so no window or origin reaches a command it is not granted.
const COMMANDS: &[&str] = &[
    "window_control",
    "get_settings",
    "backdrop_status",
    "autostart_status",
    "open_login_items",
    "update_setting",
    "reset_settings",
    "check_for_updates",
    "update_install_mode",
    "open_manual_update",
    "discovered_update",
    "update_release_notes",
    "install_update",
    "connect_messenger",
    "open_messenger_anyway",
    "open_log_folder",
    "restart_app",
    "open_custom_css",
    "send_test_notification",
    "copy_share_message",
    "open_github",
    "messenger_account",
    "messenger_supports_calls",
    "set_messenger_account",
    "messenger_profile",
    "log_out",
    "unsent_messages_count",
    "delete_unsent_messages",
    "open_facebook_language",
    "list_themes",
    "add_theme",
    "remove_theme",
    "open_themes_folder",
    "open_theme_guide",
    "refresh_theme_catalogs",
    "choose_catalog_theme",
    "catalog_theme_preview",
    "inspect_theme_link",
    "add_theme_link",
    "list_theme_sources",
    "remove_theme_source",
    "list_fonts",
    "notification_sounds",
    "choose_notification_sound",
    "preview_notification_sound",
    "copy_messenger_sound",
    "choose_download",
    "prepare_download",
    "share_download",
    "export_conversation",
    "copy_image",
];

/// Deflate every `locales/<code>.json` into `OUT_DIR/locales/`. The binary
/// embeds these (`i18n.rs`) and inflates only the languages a launch uses.
fn deflate_locales() {
    println!("cargo:rerun-if-changed=locales");
    let out =
        std::path::Path::new(&std::env::var_os("OUT_DIR").expect("OUT_DIR is set")).join("locales");
    std::fs::create_dir_all(&out).expect("create OUT_DIR/locales");
    for entry in std::fs::read_dir("locales").expect("read locales/") {
        let path = entry.expect("read locales/ entry").path();
        if path.extension().is_none_or(|extension| extension != "json") {
            continue;
        }
        let json = std::fs::read(&path).expect("read a locale");
        let name = path.file_name().expect("locale file name");
        let deflated = miniz_oxide::deflate::compress_to_vec(&json, 10);
        std::fs::write(out.join(name).with_extension("json.deflate"), deflated)
            .expect("write a deflated locale");
    }
}

fn main() {
    deflate_locales();
    println!("cargo:rerun-if-env-changed=CHATPANE_BUILD_REVISION");
    let revision = std::env::var("CHATPANE_BUILD_REVISION").unwrap_or_else(|_| "local".into());
    assert!(
        revision == "local"
            || (revision.len() == 40 && revision.bytes().all(|b| b.is_ascii_hexdigit()))
    );
    println!("cargo:rustc-env=CHATPANE_BUILD_REVISION={revision}");
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)),
    )
    .expect("failed to run the Tauri build script");
}
