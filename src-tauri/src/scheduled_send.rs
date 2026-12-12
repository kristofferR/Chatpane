//! Durable, at-most-once scheduled submissions. Persist a claim before touching
//! Messenger; an interrupted claim is uncertain, never automatically replayed.
use std::{
    collections::{BTreeMap, BTreeSet},
    io::Write,
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Duration,
};

use serde::{Deserialize, Serialize};
use tauri::{Listener, Manager};

use crate::i18n::t;

const EVENT: &str = "chatpane:scheduled-send";
const GRACE_MS: u64 = 120_000;
const SENDING_EXTRA_GRACE_MS: u64 = 15_000;
/// Cap individual sleeps while items are queued so wall-clock jumps and system
/// sleep/wake still expire overdue messages promptly. An empty queue sleeps
/// indefinitely until notified.
const MAX_WATCH_SLEEP: Duration = Duration::from_secs(60);
const MAX_ITEMS: usize = 100;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum Status {
    Draft,
    Scheduled,
    Sending,
    Missed,
    MissedDraft,
    Uncertain,
}

#[derive(Clone, Deserialize, Serialize, PartialEq, Eq)]
struct Message {
    id: String,
    account: String,
    thread: String,
    text: String,
    due: u64,
    status: Status,
    #[serde(default)]
    notified: bool,
    #[serde(default)]
    toast_seen: bool,
}

impl Message {
    fn eligible(&self, now: u64) -> bool {
        self.status == Status::Scheduled
            && now >= self.due
            && now <= self.due.saturating_add(GRACE_MS)
    }

    fn expire(&mut self, now: u64) {
        if now > self.due.saturating_add(GRACE_MS) {
            if self.status == Status::Scheduled {
                self.status = Status::Missed;
            } else if self.status == Status::Draft {
                self.status = Status::MissedDraft;
            } else if self.status == Status::Sending
                && now > self.due.saturating_add(GRACE_MS + SENDING_EXTRA_GRACE_MS)
            {
                self.status = Status::Uncertain;
            }
        }
    }

    fn needs_expire(&self, now: u64) -> bool {
        match self.status {
            Status::Scheduled | Status::Draft => now > self.due.saturating_add(GRACE_MS),
            Status::Sending => now > self.due.saturating_add(GRACE_MS + SENDING_EXTRA_GRACE_MS),
            Status::Missed | Status::MissedDraft | Status::Uncertain => false,
        }
    }

    fn needs_warning(&self) -> bool {
        matches!(
            self.status,
            Status::Missed | Status::MissedDraft | Status::Uncertain
        ) && !self.notified
    }

    fn next_deadline_ms(&self) -> Option<u64> {
        match self.status {
            Status::Scheduled | Status::Draft => self
                .due
                .checked_add(GRACE_MS)
                .and_then(|deadline| deadline.checked_add(1)),
            Status::Sending => self
                .due
                .checked_add(GRACE_MS + SENDING_EXTRA_GRACE_MS)
                .and_then(|deadline| deadline.checked_add(1)),
            Status::Missed | Status::MissedDraft | Status::Uncertain => None,
        }
    }
}

struct Store {
    path: PathBuf,
    items: Vec<Message>,
    unavailable: bool,
    revision: u64,
}

impl Store {
    fn recovery_marker(path: &std::path::Path) -> PathBuf {
        path.with_extension("recovery")
    }

    fn at_risk(&self, items: &[Message]) -> BTreeSet<(String, String)> {
        let previous: BTreeMap<_, _> = self
            .items
            .iter()
            .map(|item| ((item.account.as_str(), item.id.as_str()), item))
            .collect();
        let next: BTreeMap<_, _> = items
            .iter()
            .map(|item| ((item.account.as_str(), item.id.as_str()), item))
            .collect();
        self.items
            .iter()
            .chain(items)
            .filter(|item| matches!(item.status, Status::Scheduled | Status::Sending))
            .filter(|item| {
                let key = (item.account.as_str(), item.id.as_str());
                previous.get(&key) != next.get(&key)
            })
            .map(|item| (item.account.clone(), item.id.clone()))
            .collect()
    }

    fn load(path: PathBuf) -> Self {
        let loaded = match std::fs::read(&path) {
            Ok(bytes) => serde_json::from_slice::<Vec<Message>>(&bytes).map_err(|e| e.to_string()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
            Err(e) => Err(e.to_string()),
        };
        let unavailable = loaded.is_err();
        if unavailable {
            log::error!("scheduled-send store could not be loaded; scheduling disabled");
        }
        let mut store = Self {
            path,
            items: loaded.unwrap_or_default(),
            unavailable,
            revision: 0,
        };
        if !store.unavailable {
            match Self::recovery_marker(&store.path).try_exists() {
                Ok(true) => {
                    // Empty markers from older versions still require full recovery.
                    let at_risk: Option<BTreeSet<(String, String)>> =
                        std::fs::read(Self::recovery_marker(&store.path))
                            .ok()
                            .and_then(|bytes| serde_json::from_slice(&bytes).ok());
                    let mut recovered = store.items.clone();
                    for item in &mut recovered {
                        if item.status == Status::Sending
                            || (item.status == Status::Scheduled
                                && at_risk.as_ref().is_none_or(|ids| {
                                    ids.contains(&(item.account.clone(), item.id.clone()))
                                }))
                        {
                            item.status = Status::Uncertain;
                            item.notified = false;
                            item.toast_seen = false;
                        }
                    }
                    if store.persist(&recovered).is_ok() {
                        store.items = recovered;
                    } else {
                        store.unavailable = true;
                        log::error!(
                            "scheduled-send recovery could not be saved; scheduling disabled"
                        );
                    }
                }
                Ok(false) => {}
                Err(error) => {
                    store.unavailable = true;
                    log::error!("scheduled-send recovery marker could not be read: {error}");
                }
            }
        }
        store
    }

    fn persist(&self, items: &[Message]) -> Result<(), String> {
        if self.unavailable {
            return Err(
                "Scheduled messages could not be loaded. Restart Chatpane to retry.".into(),
            );
        }
        let parent = self.path.parent().ok_or("No schedule directory")?;
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        // The marker is durable before publication. Recovery scopes scheduled
        // records to changed identities and always handles in-flight claims.
        let marker_contents =
            serde_json::to_vec(&self.at_risk(items)).map_err(|e| e.to_string())?;
        let marker = Self::recovery_marker(&self.path);
        std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .open(&marker)
            .and_then(|mut file| {
                file.write_all(&marker_contents)?;
                file.sync_all()
            })
            .map_err(|e| e.to_string())?;
        #[cfg(unix)]
        std::fs::File::open(parent)
            .and_then(|f| f.sync_all())
            .map_err(|e| e.to_string())?;
        let temp = parent.join(format!(".scheduled-{}.tmp", uuid::Uuid::new_v4()));
        let result = (|| {
            let mut options = std::fs::OpenOptions::new();
            options.write(true).create_new(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                options.mode(0o600);
            }
            let mut file = options.open(&temp).map_err(|e| e.to_string())?;
            file.write_all(&serde_json::to_vec(items).map_err(|e| e.to_string())?)
                .map_err(|e| e.to_string())?;
            file.sync_all().map_err(|e| e.to_string())?;
            drop(file);
            crate::settings::replace_file(&temp, &self.path).map_err(|e| e.to_string())?;
            #[cfg(unix)]
            std::fs::File::open(parent)
                .and_then(|f| f.sync_all())
                .map_err(|e| e.to_string())?;
            std::fs::remove_file(&marker).map_err(|e| e.to_string())?;
            #[cfg(unix)]
            if let Err(error) = std::fs::File::open(parent).and_then(|f| f.sync_all()) {
                // The queue is already durable. If the marker reappears after
                // a crash, recovery will conservatively disable those sends.
                log::warn!("scheduled-send recovery marker removal could not be synced: {error}");
            }
            Ok(())
        })();
        if result.is_err() {
            let _ = std::fs::remove_file(temp);
        }
        result
    }

    fn commit(&mut self, items: Vec<Message>) -> Result<(), String> {
        // A failed fsync may already have published the file. Stop all further
        // sends until reload instead of letting memory contradict durable state.
        if let Err(error) = self.persist(&items) {
            self.unavailable = true;
            log::error!("scheduled-send persistence failed: {error}");
            return Err(t("schedule.error.save_failed").into());
        }
        self.items = items;
        self.revision = self.revision.wrapping_add(1);
        Ok(())
    }

    fn next_watch_wait(&self, now: u64) -> Option<Duration> {
        if self.unavailable {
            return None;
        }
        let earliest = self
            .items
            .iter()
            .filter_map(Message::next_deadline_ms)
            .min()?;
        Some(Duration::from_millis(earliest.saturating_sub(now)).min(MAX_WATCH_SLEEP))
    }

    /// Expire overdue items, mark unnotified failures, and return whether to
    /// show a warning.
    fn sweep(&mut self, now: u64) -> bool {
        if self.unavailable {
            return false;
        }
        let needs_work = self
            .items
            .iter()
            .any(|item| item.needs_expire(now) || item.needs_warning());
        if needs_work {
            let mut items = self.items.clone();
            let mut changed = false;
            let mut warn = false;
            for item in &mut items {
                let before = item.status;
                item.expire(now);
                changed |= before != item.status;
                if item.needs_warning() {
                    item.notified = true;
                    changed = true;
                    warn = true;
                }
            }
            changed && self.commit(items).is_ok() && warn
        } else {
            false
        }
    }

    fn apply(
        &mut self,
        request: &Request,
        label: &str,
        now: u64,
    ) -> Result<Option<String>, String> {
        if self.unavailable {
            return Err(t("schedule.error.unavailable").into());
        }
        if !valid_account(&request.account) {
            return Err(t("schedule.error.sign_in").into());
        }
        if !delivery_window(label)
            && matches!(
                request.op.as_str(),
                "claim" | "sent" | "missed" | "uncertain" | "defer"
            )
        {
            return Err(t("schedule.error.wrong_window").into());
        }
        if request.op == "list" {
            return Ok(None);
        }
        let mut items = self.items.clone();
        let mut claimed = None;
        match request.op.as_str() {
            "save" => {
                let text = request
                    .text
                    .as_deref()
                    .ok_or(t("schedule.error.text_missing"))?;
                let thread = request
                    .thread
                    .as_deref()
                    .and_then(crate::actions::validated_thread_path)
                    .ok_or(t("schedule.error.invalid_conversation"))?;
                let due = request.due.ok_or(t("schedule.error.choose_time"))?;
                if text.trim().is_empty() || text.chars().count() > 2_000 {
                    return Err(t("schedule.error.length").into());
                }
                if due <= now || due > now.saturating_add(366 * 24 * 60 * 60 * 1000) {
                    return Err(t("schedule.error.time_range").into());
                }
                let id = request
                    .id
                    .clone()
                    .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
                claimed = Some(id.clone());
                if request.id.is_some() {
                    let item = items
                        .iter_mut()
                        .find(|m| m.id == id && m.account == request.account)
                        .ok_or(t("schedule.error.message_gone"))?;
                    if item.status == Status::Sending {
                        return Err(t("schedule.error.already_sending").into());
                    }
                    let status = if matches!(item.status, Status::Draft | Status::MissedDraft) {
                        Status::Draft
                    } else {
                        Status::Scheduled
                    };
                    *item = Message {
                        id,
                        account: request.account.clone(),
                        thread,
                        text: text.into(),
                        due,
                        status,
                        notified: false,
                        toast_seen: false,
                    };
                } else {
                    if items
                        .iter()
                        .filter(|m| m.account == request.account)
                        .count()
                        >= MAX_ITEMS
                    {
                        return Err(t("schedule.error.full").into());
                    }
                    items.push(Message {
                        id,
                        account: request.account.clone(),
                        thread,
                        text: text.into(),
                        due,
                        status: Status::Draft,
                        notified: false,
                        toast_seen: false,
                    });
                }
            }
            "arm" => {
                let item = items
                    .iter_mut()
                    .find(|m| Some(&m.id) == request.id.as_ref() && m.account == request.account)
                    .ok_or(t("schedule.error.message_gone"))?;
                if item.status != Status::Draft || now >= item.due {
                    return Err(t("schedule.error.choose_new_time").into());
                }
                item.status = Status::Scheduled;
            }
            "claim" => {
                if items
                    .iter()
                    .any(|m| m.account == request.account && m.status == Status::Sending)
                {
                    return Ok(None);
                }
                let item = items
                    .iter_mut()
                    .find(|m| Some(&m.id) == request.id.as_ref() && m.account == request.account)
                    .ok_or(t("schedule.error.message_gone"))?;
                if !item.eligible(now) {
                    return Ok(None);
                }
                item.status = Status::Sending;
                claimed = Some(item.id.clone());
            }
            "sent" | "missed" | "uncertain" | "defer" => {
                let index = items
                    .iter()
                    .position(|m| {
                        Some(&m.id) == request.id.as_ref() && m.account == request.account
                    })
                    .ok_or(t("schedule.error.message_gone"))?;
                if items[index].status != Status::Sending || request.due != Some(items[index].due) {
                    return Err(t("schedule.error.not_sending").into());
                }
                match request.op.as_str() {
                    "sent" => {
                        items.remove(index);
                    }
                    "defer" if now <= items[index].due.saturating_add(GRACE_MS) => {
                        items[index].status = Status::Scheduled
                    }
                    "uncertain" => items[index].status = Status::Uncertain,
                    _ => items[index].status = Status::Missed,
                }
            }
            "cancel" | "seen" => {
                let index = items
                    .iter()
                    .position(|m| {
                        Some(&m.id) == request.id.as_ref() && m.account == request.account
                    })
                    .ok_or(t("schedule.error.message_gone"))?;
                if request.op == "seen" {
                    if matches!(
                        items[index].status,
                        Status::Missed | Status::MissedDraft | Status::Uncertain
                    ) {
                        items[index].toast_seen = true;
                    }
                } else {
                    if items[index].status == Status::Sending {
                        return Err(t("schedule.error.already_sending").into());
                    }
                    items.remove(index);
                }
            }
            _ => return Err("Unknown schedule action".into()),
        }
        self.commit(items)?;
        Ok(claimed)
    }
}

pub(crate) fn valid_account(account: &str) -> bool {
    !account.is_empty() && account.len() <= 32 && account.bytes().all(|b| b.is_ascii_digit())
}

fn delivery_window(label: &str) -> bool {
    label == "main" || label.starts_with("win-")
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    request: String,
    op: String,
    account: String,
    id: Option<String>,
    thread: Option<String>,
    text: Option<String>,
    due: Option<u64>,
}

#[derive(Serialize)]
struct Reply<'a> {
    request: &'a str,
    data: String,
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

struct ScheduledSendState {
    store: Arc<Mutex<Store>>,
    wake: Arc<tokio::sync::Notify>,
}

async fn watch_loop(
    store: Arc<Mutex<Store>>,
    wake: Arc<tokio::sync::Notify>,
    now: impl Fn() -> u64,
    on_warn: impl Fn(),
) {
    loop {
        let warn = store.lock().unwrap().sweep(now());
        if warn {
            on_warn();
        }
        // Persistence and warning delivery may have consumed the remaining wait.
        let next_wait = store.lock().unwrap().next_watch_wait(now());
        match next_wait {
            None => wake.notified().await,
            Some(wait) => {
                let _ = tokio::time::timeout(wait, wake.notified()).await;
            }
        }
    }
}

fn respond(
    app: &tauri::AppHandle,
    label: &str,
    request: &Request,
    outcome: Result<Option<String>, String>,
) {
    let state = app.state::<ScheduledSendState>();
    let store = state.store.lock().unwrap();
    let rows: Vec<_> = store
        .items
        .iter()
        .filter(|m| m.account == request.account)
        .collect();
    let (claimed, error) = match outcome {
        Ok(id) => (id, None),
        Err(e) => (None, Some(e)),
    };
    let data = serde_json::json!({ "items": rows, "claimed": if request.op == "claim" { claimed.clone() } else { None }, "saved": if request.op == "save" { claimed } else { None }, "error": error, "can_deliver": delivery_window(label) }).to_string();
    let reply = Reply {
        request: &request.request,
        data,
    };
    let event = format!("{EVENT}-result");
    let signature = app
        .state::<crate::AppState>()
        .download_reveal_tokens
        .lock()
        .unwrap()
        .get(label)
        .and_then(|secret| crate::result_signature(secret, &event, &reply));
    if let (Some(signature), Some(window)) = (signature, app.get_webview_window(label)) {
        let detail = serde_json::json!({"request": reply.request, "data": reply.data, "signature": signature});
        let _ = window.eval(format!(
            "window.dispatchEvent(new CustomEvent('{event}', {{detail:{detail}}}));"
        ));
    }
}

/// Scheduled messages, in the config directory.
pub(crate) const STORE_FILE: &str = "scheduled-messages.json";

/// Every file the scheduled-message store keeps in `dir`: the queue, its
/// recovery marker, and snapshots a crash left mid-save. All hold account and
/// thread ids, and the queue holds message text (Log Out; Ref #356).
pub(crate) fn account_files(dir: &std::path::Path) -> Vec<PathBuf> {
    let store = dir.join(STORE_FILE);
    let mut files = vec![Store::recovery_marker(&store), store];
    if let Ok(entries) = std::fs::read_dir(dir) {
        files.extend(entries.flatten().map(|entry| entry.path()).filter(|path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| name.starts_with(".scheduled-") && name.ends_with(".tmp"))
        }));
    }
    files
}

pub(crate) fn install(app: &tauri::AppHandle, single_instance: bool) {
    let Ok(directory) = app.path().app_config_dir() else {
        return;
    };
    // Independent app processes would have independent claim locks. Keep the
    // feature disabled under the existing experimental multi-instance setting.
    if !single_instance {
        return;
    }
    let mut store = Store::load(directory.join(STORE_FILE));
    let mut recovered = store.items.clone();
    let mut changed = false;
    for item in &mut recovered {
        if item.status == Status::Sending {
            item.status = Status::Uncertain;
            changed = true;
        }
    }
    if changed {
        let _ = store.commit(recovered);
    }
    let store = Arc::new(Mutex::new(store));
    let wake = Arc::new(tokio::sync::Notify::new());
    app.manage(ScheduledSendState {
        store: Arc::clone(&store),
        wake: Arc::clone(&wake),
    });
    let handle = app.clone();
    app.listen_any(EVENT, move |event| {
        let Ok(signed) = serde_json::from_str::<crate::SignedAction>(event.payload()) else {
            return;
        };
        let Some(label) = crate::signed_action_window(&handle, EVENT, &signed) else {
            return;
        };
        let Ok(request) = serde_json::from_str::<Request>(&signed.message) else {
            return;
        };
        if request.request.len() != 32 || !request.request.bytes().all(|b| b.is_ascii_hexdigit()) {
            return;
        }
        let handle = handle.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let state = handle.state::<ScheduledSendState>();
            let (outcome, committed) = {
                let mut store = state.store.lock().unwrap();
                let before = store.revision;
                let outcome = store.apply(&request, &label, now_ms());
                (outcome, store.revision != before)
            };
            if committed {
                state.wake.notify_one();
            }
            respond(&handle, &label, &request, outcome);
        });
    });
    let handle = app.clone();
    tauri::async_runtime::spawn(watch_loop(store, wake, now_ms, move || {
        crate::notifications::show_scheduled_send_warning(&handle);
    }));
}

#[cfg(test)]
mod tests {
    use super::*;
    fn message() -> Message {
        Message {
            id: "a".into(),
            account: "123".into(),
            thread: "/t/456/".into(),
            text: "hello".into(),
            due: 1_000,
            status: Status::Scheduled,
            notified: false,
            toast_seen: false,
        }
    }
    #[test]
    fn grace_window_is_inclusive_but_never_extends_after_a_miss() {
        let mut m = message();
        assert!(!m.eligible(999));
        assert!(m.eligible(1_000));
        assert!(m.eligible(121_000));
        assert!(!m.eligible(121_001));
        m.expire(121_001);
        assert_eq!(m.status, Status::Missed);
        assert!(!m.eligible(1_000));
    }
    #[test]
    fn interrupted_submission_is_never_retryable() {
        let mut m = message();
        m.status = Status::Sending;
        assert!(!m.eligible(1_000));
        m.expire(136_001);
        assert_eq!(m.status, Status::Uncertain);
        assert!(!m.eligible(1_000));
    }
    #[test]
    fn persistence_and_claims_prevent_duplicate_delivery() {
        let dir =
            std::env::temp_dir().join(format!("chatpane-schedule-test-{}", uuid::Uuid::new_v4()));
        let path = dir.join("messages.json");
        let mut store = Store::load(path.clone());
        store.commit(vec![message()]).unwrap();
        let mut req = Request {
            request: "a".repeat(32),
            op: "claim".into(),
            account: "123".into(),
            id: Some("a".into()),
            thread: None,
            text: None,
            due: None,
        };
        assert_eq!(store.apply(&req, "win-1", 1_000).unwrap(), Some("a".into()));
        req.account = "999".into();
        assert!(store.apply(&req, "main", 1_000).is_err());
        req.account = "123".into();
        assert_eq!(store.apply(&req, "main", 1_000).unwrap(), None);
        let loaded = Store::load(path);
        assert_eq!(loaded.items[0].status, Status::Sending);
        req.op = "cancel".into();
        assert!(store.apply(&req, "main", 1_000).is_err());
        req.op = "defer".into();
        req.due = Some(1_000);
        store.apply(&req, "win-1", 121_001).unwrap();
        assert_eq!(store.items[0].status, Status::Missed);
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn saved_draft_cannot_send_until_the_composer_clear_is_acknowledged() {
        let dir =
            std::env::temp_dir().join(format!("chatpane-schedule-test-{}", uuid::Uuid::new_v4()));
        let mut store = Store::load(dir.join("messages.json"));
        let mut req = Request {
            request: "a".repeat(32),
            op: "save".into(),
            account: "123".into(),
            id: None,
            thread: Some("/t/456/".into()),
            text: Some("hello".into()),
            due: Some(2_000),
        };
        let saved = store.apply(&req, "main", 1_000).unwrap().unwrap();
        assert_eq!(store.items[0].status, Status::Draft);
        req.id = Some(saved.clone());
        req.op = "claim".into();
        assert_eq!(store.apply(&req, "main", 2_000).unwrap(), None);
        req.op = "arm".into();
        store.apply(&req, "main", 1_500).unwrap();
        req.op = "claim".into();
        assert_eq!(store.apply(&req, "main", 2_000).unwrap(), Some(saved));
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn rescheduling_keeps_existing_message_armed_without_a_second_request() {
        let dir =
            std::env::temp_dir().join(format!("chatpane-schedule-test-{}", uuid::Uuid::new_v4()));
        let path = dir.join("messages.json");
        let mut store = Store::load(path.clone());
        store.commit(vec![message()]).unwrap();
        let req = Request {
            request: "a".repeat(32),
            op: "save".into(),
            account: "123".into(),
            id: Some("a".into()),
            thread: Some("/t/456/".into()),
            text: Some("hello".into()),
            due: Some(2_000),
        };
        store.apply(&req, "main", 1_000).unwrap();
        let reloaded = Store::load(path);
        assert_eq!(reloaded.items[0].status, Status::Scheduled);
        assert_eq!(reloaded.items[0].due, 2_000);
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn rescheduling_a_recovered_draft_still_requires_arming() {
        let dir =
            std::env::temp_dir().join(format!("chatpane-schedule-test-{}", uuid::Uuid::new_v4()));
        let mut store = Store::load(dir.join("messages.json"));
        let mut draft = message();
        draft.status = Status::Draft;
        store.commit(vec![draft]).unwrap();
        let mut req = Request {
            request: "a".repeat(32),
            op: "save".into(),
            account: "123".into(),
            id: Some("a".into()),
            thread: Some("/t/456/".into()),
            text: Some("hello".into()),
            due: Some(2_000),
        };
        store.apply(&req, "main", 1_000).unwrap();
        assert_eq!(store.items[0].status, Status::Draft);
        req.op = "claim".into();
        assert_eq!(store.apply(&req, "main", 2_000).unwrap(), None);
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn expired_unarmed_draft_still_requires_composer_clear_before_rescheduling() {
        let dir =
            std::env::temp_dir().join(format!("chatpane-schedule-test-{}", uuid::Uuid::new_v4()));
        let mut store = Store::load(dir.join("messages.json"));
        let mut draft = message();
        draft.status = Status::Draft;
        draft.expire(121_001);
        assert_eq!(draft.status, Status::MissedDraft);
        store.commit(vec![draft]).unwrap();
        let mut req = Request {
            request: "a".repeat(32),
            op: "save".into(),
            account: "123".into(),
            id: Some("a".into()),
            thread: Some("/t/456/".into()),
            text: Some("hello".into()),
            due: Some(200_000),
        };
        store.apply(&req, "main", 122_000).unwrap();
        assert_eq!(store.items[0].status, Status::Draft);
        req.op = "claim".into();
        assert_eq!(store.apply(&req, "win-1", 200_000).unwrap(), None);
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn a_stale_claim_from_another_account_does_not_block_delivery() {
        let dir =
            std::env::temp_dir().join(format!("chatpane-schedule-test-{}", uuid::Uuid::new_v4()));
        let mut store = Store::load(dir.join("messages.json"));
        let mut foreign = message();
        foreign.status = Status::Sending;
        let mut current = message();
        current.id = "b".into();
        current.account = "999".into();
        store.commit(vec![foreign, current]).unwrap();
        let req = Request {
            request: "a".repeat(32),
            op: "claim".into(),
            account: "999".into(),
            id: Some("b".into()),
            thread: None,
            text: None,
            due: None,
        };
        assert_eq!(store.apply(&req, "main", 1_000).unwrap(), Some("b".into()));
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn schedule_limit_counts_only_the_current_account() {
        let dir =
            std::env::temp_dir().join(format!("chatpane-schedule-test-{}", uuid::Uuid::new_v4()));
        let mut store = Store::load(dir.join("messages.json"));
        let mut items = vec![message(); MAX_ITEMS];
        for (index, item) in items.iter_mut().enumerate() {
            item.id = index.to_string();
        }
        store.commit(items).unwrap();
        let mut req = Request {
            request: "a".repeat(32),
            op: "save".into(),
            account: "999".into(),
            id: None,
            thread: Some("/t/456/".into()),
            text: Some("hello".into()),
            due: Some(2_000),
        };
        store.apply(&req, "main", 1_000).unwrap();
        req.account = "123".into();
        assert!(store.apply(&req, "main", 1_000).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn unreadable_store_is_not_overwritten() {
        let dir =
            std::env::temp_dir().join(format!("chatpane-schedule-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("messages.json");
        std::fs::write(&path, "broken").unwrap();
        let mut store = Store::load(path.clone());
        assert!(store.commit(Vec::new()).is_err());
        assert_eq!(std::fs::read_to_string(path).unwrap(), "broken");
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn published_schedule_with_recovery_marker_cannot_send_after_restart() {
        let dir =
            std::env::temp_dir().join(format!("chatpane-schedule-test-{}", uuid::Uuid::new_v4()));
        let path = dir.join("messages.json");
        let mut store = Store::load(path.clone());
        store.commit(vec![message()]).unwrap();
        std::fs::write(Store::recovery_marker(&path), "").unwrap();

        let recovered = Store::load(path.clone());
        assert!(!recovered.unavailable);
        assert_eq!(recovered.items[0].status, Status::Uncertain);
        assert!(!recovered.items[0].eligible(1_000));
        assert!(!Store::recovery_marker(&path).exists());
        assert_eq!(Store::load(path).items[0].status, Status::Uncertain);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn recovery_only_disables_sends_changed_by_the_interrupted_commit() {
        let dir =
            std::env::temp_dir().join(format!("chatpane-schedule-test-{}", uuid::Uuid::new_v4()));
        let path = dir.join("messages.json");
        let mut store = Store::load(path.clone());
        let unchanged = message();
        let mut changed = message();
        changed.id = "b".into();
        let mut removed = message();
        removed.id = "c".into();
        removed.status = Status::Sending;
        let mut other_account = message();
        other_account.account = "999".into();
        let mut in_flight = message();
        in_flight.id = "e".into();
        in_flight.status = Status::Sending;
        store
            .commit(vec![
                unchanged.clone(),
                changed.clone(),
                removed,
                other_account.clone(),
                in_flight.clone(),
            ])
            .unwrap();

        changed.text = "edited".into();
        let mut added = message();
        added.id = "d".into();
        let updated = vec![unchanged, changed, other_account, added, in_flight];
        let at_risk = store.at_risk(&updated);
        assert_eq!(
            at_risk,
            BTreeSet::from([
                ("123".into(), "b".into()),
                ("123".into(), "c".into()),
                ("123".into(), "d".into()),
            ])
        );

        std::fs::write(&path, serde_json::to_vec(&updated).unwrap()).unwrap();
        std::fs::write(
            Store::recovery_marker(&path),
            serde_json::to_vec(&at_risk).unwrap(),
        )
        .unwrap();
        let recovered = Store::load(path);
        assert_eq!(recovered.items[0].status, Status::Scheduled);
        assert_eq!(recovered.items[1].status, Status::Uncertain);
        assert_eq!(recovered.items[2].status, Status::Scheduled);
        assert_eq!(recovered.items[3].status, Status::Uncertain);
        assert_eq!(recovered.items[4].status, Status::Uncertain);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn sweep_computes_exact_and_capped_waits_and_sleeps_indefinitely_when_idle() {
        let dir =
            std::env::temp_dir().join(format!("chatpane-schedule-test-{}", uuid::Uuid::new_v4()));
        let mut store = Store::load(dir.join("messages.json"));

        // Empty queue needs no timer at all.
        assert!(!store.sweep(1_000));
        assert_eq!(store.next_watch_wait(1_000), None);

        // Far-future item clamps sleep to MAX_WATCH_SLEEP for clock-jump resilience.
        let mut far = message();
        far.due = 10_000_000;
        store.commit(vec![far]).unwrap();
        assert!(!store.sweep(1_000));
        assert_eq!(store.next_watch_wait(1_000), Some(MAX_WATCH_SLEEP));

        // Near-term item sleeps until due + GRACE_MS + 1.
        let mut near = message();
        near.due = 1_000;
        store.commit(vec![near]).unwrap();
        assert!(!store.sweep(120_000));
        assert_eq!(
            store.next_watch_wait(120_000),
            Some(Duration::from_millis(1_001))
        );

        // In-flight Sending item sleeps until due + GRACE_MS + 15_000 + 1.
        let mut sending = message();
        sending.due = 1_000;
        sending.status = Status::Sending;
        store.commit(vec![sending]).unwrap();
        assert!(!store.sweep(130_000));
        assert_eq!(
            store.next_watch_wait(130_000),
            Some(Duration::from_millis(6_001))
        );

        // Once expired and notified, no further wakeups are needed.
        assert!(store.sweep(136_001));
        assert_eq!(store.next_watch_wait(136_001), None);
        assert_eq!(store.items[0].status, Status::Uncertain);
        assert!(store.items[0].notified);
        assert!(!store.sweep(200_000));
        assert_eq!(store.next_watch_wait(200_000), None);

        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn watcher_rechecks_deadlines_after_warning_delivery() {
        use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};

        let dir =
            std::env::temp_dir().join(format!("chatpane-schedule-test-{}", uuid::Uuid::new_v4()));
        let mut store = Store::load(dir.join("messages.json"));
        let mut expired = message();
        expired.due = 1;
        let mut next = message();
        next.id = "next".into();
        next.due = 83_000;
        store.commit(vec![expired, next]).unwrap();
        let store = Arc::new(Mutex::new(store));
        let clock = Arc::new(AtomicU64::new(200_000));
        let warnings = Arc::new(AtomicUsize::new(0));
        let warned = Arc::new(tokio::sync::Notify::new());

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_time()
            .build()
            .unwrap();
        rt.block_on(async {
            let read_clock = Arc::clone(&clock);
            let loop_warnings = Arc::clone(&warnings);
            let loop_warned = Arc::clone(&warned);
            let task = tokio::spawn(watch_loop(
                Arc::clone(&store),
                Arc::new(tokio::sync::Notify::new()),
                move || read_clock.load(Ordering::SeqCst),
                move || {
                    // Simulate persistence/warning work crossing the next deadline.
                    clock.store(205_000, Ordering::SeqCst);
                    if loop_warnings.fetch_add(1, Ordering::SeqCst) == 1 {
                        loop_warned.notify_one();
                    }
                },
            ));

            tokio::time::timeout(Duration::from_millis(500), warned.notified())
                .await
                .expect("the next message should expire without another 3001ms sleep");
            assert_eq!(warnings.load(Ordering::SeqCst), 2);
            assert_eq!(store.lock().unwrap().items[1].status, Status::Missed);
            task.abort();
        });
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn watcher_sleeps_when_empty_and_wakes_promptly_for_earlier_or_due_messages() {
        use std::sync::atomic::{AtomicUsize, Ordering};

        let dir =
            std::env::temp_dir().join(format!("chatpane-schedule-test-{}", uuid::Uuid::new_v4()));
        let store = Arc::new(Mutex::new(Store::load(dir.join("messages.json"))));
        let wake = Arc::new(tokio::sync::Notify::new());
        let clock_reads = Arc::new(AtomicUsize::new(0));
        let warnings = Arc::new(AtomicUsize::new(0));
        let warned = Arc::new(tokio::sync::Notify::new());

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_time()
            .build()
            .unwrap();

        rt.block_on(async {
            let loop_store = Arc::clone(&store);
            let loop_wake = Arc::clone(&wake);
            let loop_clock_reads = Arc::clone(&clock_reads);
            let loop_warnings = Arc::clone(&warnings);
            let loop_warned = Arc::clone(&warned);
            let task = tokio::spawn(watch_loop(
                loop_store,
                loop_wake,
                move || {
                    loop_clock_reads.fetch_add(1, Ordering::SeqCst);
                    now_ms()
                },
                move || {
                    loop_warnings.fetch_add(1, Ordering::SeqCst);
                    loop_warned.notify_one();
                },
            ));

            // 1. Empty queue runs one initial sweep and then parks without polling.
            tokio::time::sleep(Duration::from_millis(80)).await;
            assert_eq!(clock_reads.load(Ordering::SeqCst), 2);
            assert_eq!(warnings.load(Ordering::SeqCst), 0);

            // 2. Queueing a far-future message schedules a long sleep; adding an
            //    earlier soon-due message wakes the watcher promptly instead of
            //    waiting for the 60s cap.
            let mut far = message();
            far.id = "far".into();
            far.due = now_ms() + 600_000;
            store.lock().unwrap().commit(vec![far.clone()]).unwrap();
            wake.notify_one();
            tokio::time::sleep(Duration::from_millis(30)).await;
            assert_eq!(warnings.load(Ordering::SeqCst), 0);

            let mut soon = message();
            soon.id = "soon".into();
            soon.due = now_ms().saturating_sub(GRACE_MS) + 50;
            store.lock().unwrap().commit(vec![far, soon]).unwrap();
            wake.notify_one();

            // 3. The soon-due message fires on time (well under 1s).
            tokio::time::timeout(Duration::from_millis(500), warned.notified())
                .await
                .expect("due scheduled message should expire and warn promptly");
            assert_eq!(warnings.load(Ordering::SeqCst), 1);
            {
                let guard = store.lock().unwrap();
                let expired = guard.items.iter().find(|m| m.id == "soon").unwrap();
                assert_eq!(expired.status, Status::Missed);
                assert!(expired.notified);
            }

            task.abort();
        });

        std::fs::remove_dir_all(dir).unwrap();
    }
}
