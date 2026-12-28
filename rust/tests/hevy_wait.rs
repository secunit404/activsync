mod support;

use activsync::auth_guard::AuthConfig;
use activsync::db::{self, Db, NewActivity};
use activsync::{AppState, build_app, schedule};
use axum::Router;
use axum::http::{Method, StatusCode};
use chrono::{DateTime, Duration, Utc};
use serde_json::{Value, json};
use support::{call, connect_services};

const BLOCKING: [(&str, &str); 6] = [
    ("awaiting_match", "decision"),
    ("needs_mapping", "mapping"),
    ("failed", "problem"),
    ("needs_review", "problem"),
    ("waiting_watch", "syncing"),
    ("syncing", "syncing"),
];

struct Harness {
    db: Db,
    state: AppState,
    app: Router,
}

fn harness() -> Harness {
    let db = Db::open_in_memory().unwrap();
    db::set_config_value(&db.lock(), "initial_sync_done", &json!(true)).unwrap();
    connect_services(&db.lock());
    let state = AppState::new(
        db.clone(),
        true,
        schedule::system_clock(),
        0.0,
        AuthConfig::sign_in_off(),
    );
    let app = build_app(state.clone(), None);
    Harness { db, state, app }
}

impl Harness {
    fn add(&self, id: i64, activity_type: &str, status: &str, start: DateTime<Utc>) {
        db::insert_activity(
            &self.db.lock(),
            &NewActivity {
                garmin_activity_id: id,
                activity_type,
                title: &format!("Activity {id}"),
                description: "",
                start_time: &start.format("%Y-%m-%d %H:%M:%S").to_string(),
                content_hash: "x",
                publish_status: status,
                garmin_data: r#"{"duration": 3600.0}"#,
                hold_reason: (status == "held").then_some("category"),
            },
            Utc::now(),
        )
        .unwrap();
    }

    fn strength(&self, id: i64, status: &str) {
        self.add(id, "strength_training", status, Utc::now());
    }

    fn workout(&self, hevy_id: &str, status: &str, source: i64) {
        self.db
            .lock()
            .execute(
                "INSERT INTO hevy_workouts (hevy_id, start_time, end_time, status, source_garmin_activity_id, created_at, updated_at)
                 VALUES (?1, 'x', 'y', ?2, ?3, 'now', 'now')",
                rusqlite::params![hevy_id, status, source],
            )
            .unwrap();
    }

    fn set_workout_status(&self, hevy_id: &str, status: &str) {
        self.db
            .lock()
            .execute(
                "UPDATE hevy_workouts SET status = ?1 WHERE hevy_id = ?2",
                [status, hevy_id],
            )
            .unwrap();
    }

    fn choose(&self, hevy_id: &str, state: &str) {
        self.db
            .lock()
            .execute(
                "INSERT OR REPLACE INTO hevy_match_schedule (hevy_id, strategy, deadline, state)
                 VALUES (?1, 'merge', 0, ?2)",
                [hevy_id, state],
            )
            .unwrap();
    }

    async fn wait_of(&self, id: i64) -> Value {
        let (status, page) = call(
            &self.app,
            Method::GET,
            "/api/v1/activities?pageSize=100",
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{page}");
        let items = page["items"].as_array().unwrap();
        let item = items
            .iter()
            .find(|i| i["garminActivityId"] == id)
            .unwrap_or_else(|| panic!("activity {id} is not listed"));
        item.get("hevyWait")
            .unwrap_or_else(|| panic!("no hevyWait in {item}"))
            .clone()
    }

    async fn publish(&self, id: i64) -> (StatusCode, Value) {
        let uri = format!("/api/v1/activities/{id}/publish");
        call(&self.app, Method::POST, &uri, None).await
    }
}

fn assert_plain(message: &str, hevy_id: &str) {
    assert!(message.contains("Hevy"), "says who it waits for: {message}");
    assert!(!message.contains(hevy_id), "names a Hevy id: {message}");
    assert!(!message.contains('_'), "names a database status: {message}");
}

#[tokio::test]
async fn the_list_says_what_each_activity_needs_from_hevy() {
    let h = harness();
    for (index, (status, _)) in BLOCKING.iter().enumerate() {
        let id = index as i64 + 1;
        h.strength(id, "pending");
        h.workout(&format!("hw-{id}"), status, id);
    }
    h.strength(20, "pending");
    h.workout("hw-20", "merged", 20);
    h.strength(21, "pending");

    for (index, (status, wait)) in BLOCKING.iter().enumerate() {
        assert_eq!(h.wait_of(index as i64 + 1).await, json!(wait), "{status}");
    }
    assert_eq!(h.wait_of(20).await, Value::Null, "Hevy is done with it");
    assert_eq!(h.wait_of(21).await, Value::Null, "no Hevy workout");
}

#[tokio::test]
async fn a_chosen_match_is_syncing_and_an_undone_one_needs_a_decision_again() {
    let h = harness();
    h.strength(1, "pending");
    h.workout("hw-1", "awaiting_match", 1);
    for state in ["waiting", "applying"] {
        h.choose("hw-1", state);
        assert_eq!(h.wait_of(1).await, json!("syncing"), "{state}");
    }
    for state in ["failed", "skipped"] {
        h.choose("hw-1", state);
        assert_eq!(h.wait_of(1).await, json!("decision"), "{state}");
    }
}

#[tokio::test]
async fn an_open_operation_on_a_finished_workout_still_counts() {
    let h = harness();
    h.strength(1, "pending");
    h.strength(2, "pending");
    h.workout("hw-1", "replaced", 1);
    h.db.lock()
        .execute(
            "INSERT INTO hevy_operations (hevy_id, kind, phase, source_activity_id, target_activity_id, created_at, updated_at)
             VALUES ('hw-1', 'replace', 'finalizing', 1, 2, 'now', 'now')",
            [],
        )
        .unwrap();
    assert_eq!(h.wait_of(1).await, json!("syncing"));
    assert_eq!(h.wait_of(2).await, json!("syncing"));

    h.db.lock()
        .execute("UPDATE hevy_operations SET phase = 'done'", [])
        .unwrap();
    assert_eq!(h.wait_of(1).await, Value::Null);
    assert_eq!(h.wait_of(2).await, Value::Null);
}

#[tokio::test]
async fn only_activities_that_can_be_published_wait() {
    let h = harness();
    for (id, status, wait) in [
        (1, "pending", json!("decision")),
        (2, "held", json!("decision")),
        (3, "missing", json!("decision")),
        (4, "excluded", Value::Null),
        (5, "published", Value::Null),
    ] {
        h.strength(id, status);
        h.workout(&format!("hw-{id}"), "awaiting_match", id);
        assert_eq!(h.wait_of(id).await, wait, "{status}");
    }
}

#[tokio::test]
async fn publish_is_refused_exactly_where_the_list_says_so() {
    let h = harness();
    for (index, (status, _)) in BLOCKING.iter().enumerate() {
        let id = index as i64 + 1;
        h.strength(id, "pending");
        h.workout(&format!("hw-{id}"), status, id);
    }
    h.strength(20, "pending");
    h.workout("hw-20", "merged", 20);

    for id in [1, 2, 3, 4, 5, 6, 20] {
        let blocked = h.wait_of(id).await != Value::Null;
        let (status, body) = h.publish(id).await;
        assert_eq!(status == StatusCode::CONFLICT, blocked, "{id}: {body}");
    }
}

#[tokio::test]
async fn a_refused_publish_says_why_in_plain_words() {
    let h = harness();
    h.strength(1, "pending");
    h.workout("hw-1", "syncing", 1);
    let row = db::get_activity(&h.db.lock(), 1).unwrap().unwrap();

    let mut told = Vec::new();
    for (status, wait) in BLOCKING {
        h.set_workout_status("hw-1", status);
        let (code, body) = h.publish(1).await;
        assert_eq!(code, StatusCode::CONFLICT, "{status}: {body}");
        let detail = body["detail"].as_str().unwrap().to_string();
        assert_plain(&detail, "hw-1");

        let batch = h
            .state
            .scheduler
            .schedule(std::slice::from_ref(&row), "single")
            .unwrap();
        assert_eq!(h.state.scheduler.run_due().await.unwrap(), 1);
        let uri = format!("/api/v1/activities/publish/batches/{}", batch.batch_id);
        let (_, outcome) = call(&h.app, Method::GET, &uri, None).await;
        assert_eq!(outcome["error"], json!(detail), "{status}");
        told.push((wait, detail));
    }
    told.dedup();
    assert_eq!(told.len(), 4, "one message per reason: {told:?}");
}

#[tokio::test]
async fn an_activity_waiting_for_a_hevy_check_can_still_be_published_by_hand() {
    let h = harness();
    db::set_config_value(
        &h.db.lock(),
        "settings",
        &json!({"hevy_enabled": true, "hevy_poll_interval_minutes": 5}),
    )
    .unwrap();
    let start = Utc::now() - Duration::hours(2);
    h.add(1, "strength_training", "pending", start);
    h.add(2, "running", "pending", start);
    h.add(3, "strength_training", "held", start);
    h.add(4, "strength_training", "pending", start);
    h.workout("hw-4", "merged", 4);

    assert_eq!(h.wait_of(1).await, json!("check"));
    assert_eq!(h.wait_of(2).await, Value::Null, "not a type Hevy records");
    assert_eq!(h.wait_of(3).await, Value::Null, "held for the owner anyway");
    assert_eq!(h.wait_of(4).await, Value::Null, "Hevy is done with it");

    let late_enough = start + Duration::minutes(60 + 5 + 5);
    for (at, wait) in [
        (late_enough - Duration::seconds(1), json!("check")),
        (late_enough + Duration::seconds(1), Value::Null),
    ] {
        db::set_config_value(&h.db.lock(), "hevy_last_success_at", &json!(db::iso(at))).unwrap();
        assert_eq!(h.wait_of(1).await, wait);
    }

    db::set_config_value(&h.db.lock(), "hevy_last_success_at", &Value::Null).unwrap();
    assert_eq!(h.wait_of(1).await, json!("check"));
    let (status, body) = h.publish(1).await;
    assert_eq!(status, StatusCode::OK, "{body}");
}
