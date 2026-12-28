use std::collections::HashMap;

use chrono::{DateTime, Duration, Utc};
use rusqlite::Connection;
use serde::Serialize;
use serde_json::Value;

use crate::config;
use crate::db::{self, ActivityRow, BlockingWorkout, DbResult};
use crate::schedule::PUBLISHABLE_STATUSES;
use crate::sync::{SyncError, SyncResult, as_python_float};
use crate::timefmt;

/// Every reason but `Check` refuses a publish by hand too.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum HevyWait {
    /// The owner has to choose how to apply the workout.
    Decision,
    /// Some of the workout's exercises have no Garmin mapping.
    Mapping,
    /// The sync stopped and only the owner can move it on.
    Problem,
    /// ActivSync is still working on it.
    Syncing,
    /// No Hevy poll has run late enough to have seen a matching workout.
    Check,
}

impl HevyWait {
    pub(crate) fn of(workout: &BlockingWorkout) -> Self {
        match workout.status.as_str() {
            "awaiting_match" if !workout.match_chosen => Self::Decision,
            "needs_mapping" => Self::Mapping,
            "failed" | "needs_review" => Self::Problem,
            _ => Self::Syncing,
        }
    }

    /// What the owner reads when a publish is refused.
    pub fn refusal(self) -> &'static str {
        match self {
            Self::Decision => "Not published: choose how to apply its Hevy workout first.",
            Self::Mapping => "Not published: map its Hevy exercises first.",
            Self::Problem => "Not published: its Hevy workout could not be synced.",
            Self::Syncing => "Not published: its Hevy workout is still syncing.",
            Self::Check => "Not published: Hevy has not been checked for a matching workout yet.",
        }
    }
}

pub(crate) fn require_unblocked(conn: &Connection, garmin_activity_id: i64) -> SyncResult<()> {
    match db::blocking_workout_for_activity(conn, garmin_activity_id)? {
        None => Ok(()),
        Some(workout) => Err(SyncError::Blocked {
            wait: HevyWait::of(&workout),
            detail: format!("hevy workout {} is {}", workout.hevy_id, workout.status),
        }),
    }
}

/// A Hevy-eligible activity waits until a Hevy poll has run late enough
/// after it ended to have seen the workout, so it is not published bare and
/// then replaced.
pub(crate) struct Settlement {
    hevy_enabled: bool,
    poll_interval_minutes: f64,
    last_success: Option<DateTime<Utc>>,
}

impl Settlement {
    pub(crate) fn load(conn: &Connection) -> DbResult<Self> {
        let cfg = config::load_config(conn, false)?;
        let default_interval = config::defaults()["hevy_poll_interval_minutes"]
            .as_f64()
            .unwrap_or(5.0);
        Ok(Self {
            hevy_enabled: db::truthy(cfg.get("hevy_enabled")),
            poll_interval_minutes: cfg
                .get("hevy_poll_interval_minutes")
                .and_then(as_python_float)
                .unwrap_or(default_interval),
            last_success: db::get_config_value(conn, "hevy_last_success_at")?
                .and_then(|v| v.as_str().and_then(timefmt::parse_timestamp)),
        })
    }

    /// Only for an activity no Hevy workout is linked to yet.
    pub(crate) fn holds(&self, row: &ActivityRow) -> bool {
        if !self.hevy_enabled {
            return false;
        }
        if row.activity_type != "strength_training" && row.activity_type != "other" {
            return false;
        }
        let duration = serde_json::from_str::<Value>(&row.garmin_data)
            .ok()
            .and_then(|data| data.get("duration").and_then(Value::as_f64))
            .filter(|d| *d >= 0.0);
        let Some(duration) = duration else {
            return true;
        };
        let Some(start) = timefmt::parse_garmin(&row.start_time) else {
            return false;
        };
        let end = start + Duration::milliseconds((duration * 1000.0) as i64);
        let release_after = end
            + Duration::milliseconds(
                ((self.poll_interval_minutes.max(0.0) + 5.0) * 60_000.0) as i64,
            );
        self.last_success.is_none_or(|at| at < release_after)
    }
}

/// By activity, with the same few queries however long the list is.
pub fn waits(conn: &Connection, rows: &[ActivityRow]) -> DbResult<HashMap<i64, HevyWait>> {
    let blocking = db::blocking_workouts(conn)?;
    let linked = db::linked_activity_ids(conn)?;
    let settlement = Settlement::load(conn)?;
    Ok(rows
        .iter()
        .filter(|row| PUBLISHABLE_STATUSES.contains(&row.publish_status.as_str()))
        .filter_map(|row| {
            let id = row.garmin_activity_id;
            let wait = match blocking.get(&id) {
                Some(workout) => HevyWait::of(workout),
                None if row.publish_status == "pending"
                    && !linked.contains(&id)
                    && settlement.holds(row) =>
                {
                    HevyWait::Check
                }
                None => return None,
            };
            Some((id, wait))
        })
        .collect())
}
