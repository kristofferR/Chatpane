#!/usr/bin/env bash
# One release only, in the disposable macOS runner after building arm64.
# The old updater can't distinguish Catalina from any other Intel Mac. Its
# last build needs the pre-UniformTypeIdentifiers dialogs. Disable the old
# plugin's GTK feature so Cargo can resolve alongside the current Linux GTK.
set -euo pipefail

sed -i.bak 's/^tauri-plugin-dialog = "2.9"$/tauri-plugin-dialog = { version = "=2.8.4", default-features = false }/' src-tauri/Cargo.toml
cargo update --manifest-path src-tauri/Cargo.toml -p tauri-plugin-dialog --precise 2.8.4
sed -i.bak 's/"minimumSystemVersion": "11.0"/"minimumSystemVersion": "10.15"/' src-tauri/tauri.conf.json
sed -i.bak 's|<string>11.0</string>|<string>10.15</string>|' share-extension/macos/Info.plist
