use rusqlite::Connection;

use super::{DbResult, OpenError, SCHEMA};

pub(super) type Step = fn(&Connection) -> DbResult<()>;

// Schema changes are appended as new steps; existing steps are never edited,
// because databases in the field have already run them.
pub(super) const STEPS: &[Step] = &[baseline];

pub(super) fn run(conn: &mut Connection, steps: &[Step]) -> Result<(), OpenError> {
    let latest = steps.len() as u32;
    let from = version(conn)?;
    if from > latest {
        return Err(OpenError::SchemaTooNew {
            found: from,
            supported: latest,
        });
    }
    if from == latest {
        return Ok(());
    }
    for (index, step) in steps.iter().enumerate().skip(from as usize) {
        let tx = conn.transaction()?;
        step(&tx)?;
        tx.pragma_update(None, "user_version", index as u32 + 1)?;
        tx.commit()?;
    }
    crate::log_info!("db", "upgraded database schema from {from} to {latest}");
    Ok(())
}

fn version(conn: &Connection) -> DbResult<u32> {
    conn.pragma_query_value(None, "user_version", |row| row.get(0))
}

fn columns(conn: &Connection, table: &str) -> DbResult<Vec<String>> {
    let mut stmt = conn.prepare(&format!("PRAGMA table_info({table})"))?;
    let names = stmt.query_map([], |row| row.get::<_, String>("name"))?;
    names.collect()
}

/// Idempotent: every database from before versioning sits at version 0 with
/// these tables already present.
fn baseline(conn: &Connection) -> DbResult<()> {
    conn.execute_batch(SCHEMA)?;
    for (table, column, definition) in [
        ("activities", "garmin_data", "TEXT NOT NULL DEFAULT '{}'"),
        ("activities", "hold_reason", "TEXT"),
        ("hevy_workouts", "lease_owner", "TEXT"),
        ("hevy_operations", "generated_calories", "REAL"),
        ("hevy_operations", "generated_avg_hr", "REAL"),
    ] {
        if !columns(conn, table)?.iter().any(|c| c == column) {
            conn.execute(
                &format!("ALTER TABLE {table} ADD COLUMN {column} {definition}"),
                [],
            )?;
        }
    }
    conn.execute("DROP TABLE IF EXISTS sessions", [])?;
    conn.execute("DELETE FROM app_config WHERE key = 'auth'", [])?;
    conn.execute("DELETE FROM auth_sessions WHERE method = 'strava'", [])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicU32, Ordering};

    use super::*;
    use crate::db::Db;

    fn has_table(conn: &Connection, name: &str) -> bool {
        conn.query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?1",
            [name],
            |row| row.get::<_, i64>(0),
        )
        .unwrap()
            == 1
    }

    #[test]
    fn fresh_database_ends_at_latest_version_with_tables() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.lock();
        assert_eq!(version(&conn).unwrap(), STEPS.len() as u32);
        assert!(has_table(&conn, "activities"));
        assert!(has_table(&conn, "hevy_workouts"));
    }

    #[test]
    fn unversioned_database_with_old_activities_table_is_upgraded() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE activities (
                garmin_activity_id INTEGER PRIMARY KEY,
                activity_type TEXT NOT NULL,
                title TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                start_time TEXT NOT NULL,
                content_hash TEXT NOT NULL,
                publish_status TEXT NOT NULL,
                strava_activity_id INTEGER,
                first_seen_at TEXT NOT NULL,
                held_since TEXT,
                published_at TEXT
            );",
        )
        .unwrap();
        assert_eq!(version(&conn).unwrap(), 0);

        run(&mut conn, STEPS).unwrap();

        let cols = columns(&conn, "activities").unwrap();
        assert!(cols.iter().any(|c| c == "garmin_data"));
        assert!(cols.iter().any(|c| c == "hold_reason"));
        assert_eq!(version(&conn).unwrap(), STEPS.len() as u32);
    }

    static RUNS: AtomicU32 = AtomicU32::new(0);

    fn counted(_: &Connection) -> DbResult<()> {
        RUNS.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }

    #[test]
    fn up_to_date_database_runs_no_step() {
        let mut conn = Connection::open_in_memory().unwrap();
        let steps: &[Step] = &[counted, counted];
        run(&mut conn, steps).unwrap();
        assert_eq!(RUNS.load(Ordering::SeqCst), 2);
        run(&mut conn, steps).unwrap();
        assert_eq!(RUNS.load(Ordering::SeqCst), 2);
        assert_eq!(version(&conn).unwrap(), 2);
    }

    #[test]
    fn failing_step_rolls_back_itself_and_keeps_earlier_steps() {
        fn first(conn: &Connection) -> DbResult<()> {
            conn.execute_batch("CREATE TABLE one (id INTEGER)")
        }
        fn second(conn: &Connection) -> DbResult<()> {
            conn.execute_batch("CREATE TABLE two (id INTEGER)")?;
            conn.execute_batch("THIS IS NOT SQL")
        }
        let mut conn = Connection::open_in_memory().unwrap();
        assert!(run(&mut conn, &[first, second]).is_err());
        assert!(has_table(&conn, "one"));
        assert!(!has_table(&conn, "two"));
        assert_eq!(version(&conn).unwrap(), 1);
    }

    #[test]
    fn database_from_a_newer_release_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("activsync.db");
        let newer = STEPS.len() as u32 + 2;
        Connection::open(&path)
            .unwrap()
            .pragma_update(None, "user_version", newer)
            .unwrap();

        let err = Db::open(&path).err().expect("newer database is refused");
        assert!(matches!(
            err,
            OpenError::SchemaTooNew { found, supported }
                if found == newer && supported == STEPS.len() as u32
        ));
        let message = err.to_string();
        assert!(message.contains(&format!("schema {newer}")));
        assert!(message.contains(&format!("up to schema {}", STEPS.len())));
    }
}
