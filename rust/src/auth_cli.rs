//! Shell access to the container already means full access to the database, so
//! these commands ask for nothing beyond that. They are safe to run while the
//! server is up: SQLite's locking and WAL keep the two connections apart.

use std::io;

use rusqlite::Connection;

use crate::auth_core;
use crate::auth_guard::ProxyAuth;
use crate::oidc_config::{self, OidcConfig};

pub const COMMANDS: [(&str, &str); 4] = [
    (
        "reset-password",
        "Set a new password and sign out every session.",
    ),
    (
        "revoke-sessions",
        "Sign out every session and forget trusted browsers.",
    ),
    ("disable-oidc", "Remove the single sign-on configuration."),
    (
        "status",
        "Show which sign-in methods are on. Never prints secrets.",
    ),
];

pub fn usage() -> String {
    let mut text = String::from(
        "Recover sign-in access to ActivSync.\n\nUsage: activsync-auth <command>\n\nCommands:\n",
    );
    for (name, help) in COMMANDS {
        text.push_str(&format!("  {name:<17}{help}\n"));
    }
    text
}

/// What the server's sign-in settings look like from the environment.
pub struct Environment<'a> {
    pub auth_disabled: bool,
    pub proxy: Option<&'a ProxyAuth>,
    pub cost: auth_core::HashCost,
}

/// Runs `command`, returning what to print on success or on failure.
pub fn run(
    conn: &Connection,
    command: &str,
    env: &Environment<'_>,
    mut prompt: impl FnMut(&str) -> io::Result<String>,
    now: f64,
) -> Result<String, String> {
    let db = |e: rusqlite::Error| e.to_string();
    match command {
        "reset-password" => {
            let password = prompt("New password: ").map_err(|e| e.to_string())?;
            if let Some(problem) = auth_core::password_problem(&password) {
                return Err(problem);
            }
            if prompt("Repeat it: ").map_err(|e| e.to_string())? != password {
                return Err("The two passwords did not match. Nothing changed.".into());
            }
            let hash = auth_core::hash_password(&password, env.cost)?;
            auth_core::set_password_hash(conn, &hash, now).map_err(db)?;
            auth_core::reset_throttle(conn).map_err(db)?;
            auth_core::revoke_all(conn, None).map_err(db)?;
            auth_core::clear_trusted_devices(conn, None).map_err(db)?;
            Ok("Password reset. Every session was signed out.".into())
        }
        "revoke-sessions" => {
            let revoked = auth_core::revoke_all(conn, None).map_err(db)?;
            auth_core::clear_trusted_devices(conn, None).map_err(db)?;
            Ok(format!("Signed out {revoked} session(s)."))
        }
        "disable-oidc" => {
            oidc_config::delete(conn).map_err(db)?;
            Ok("Single sign-on removed. Sign in with your password.".into())
        }
        "status" => Ok([
            format!(
                "Owner claimed:        {}",
                if auth_core::owner_claimed(conn).map_err(db)? {
                    "yes"
                } else {
                    "no"
                }
            ),
            format!(
                "Authentication:       {}",
                if env.auth_disabled { "DISABLED" } else { "on" }
            ),
            format!(
                "Single sign-on:       {}",
                describe_oidc(oidc_config::load(conn).map_err(db)?.as_ref())
            ),
            format!("Proxy header:         {}", describe_proxy(env.proxy)),
            format!(
                "Active sessions:      {}",
                auth_core::list_sessions(conn).map_err(db)?.len()
            ),
        ]
        .join("\n")),
        _ => Err(usage()),
    }
}

fn describe_oidc(oidc: Option<&OidcConfig>) -> String {
    match oidc {
        None => "off".into(),
        Some(oidc) => format!(
            "{} ({}), {}",
            oidc.display_name,
            oidc.issuer,
            if oidc.linked.is_some() {
                "linked"
            } else {
                "not linked"
            }
        ),
    }
}

fn describe_proxy(proxy: Option<&ProxyAuth>) -> String {
    match proxy {
        None => "off".into(),
        Some(proxy) => format!(
            "{} from {}",
            proxy.header,
            proxy
                .trusted
                .iter()
                .map(ToString::to_string)
                .collect::<Vec<_>>()
                .join(", ")
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{self, Db};

    const NOW: f64 = 1_700_000_000.0;

    fn env() -> Environment<'static> {
        Environment {
            auth_disabled: false,
            proxy: None,
            cost: auth_core::HashCost::cheapest(),
        }
    }

    fn answers(list: &[&str]) -> impl FnMut(&str) -> io::Result<String> {
        let mut list: Vec<String> = list.iter().rev().map(|s| s.to_string()).collect();
        move |_| Ok(list.pop().unwrap())
    }

    fn no_prompt(_: &str) -> io::Result<String> {
        panic!("this command asks for nothing")
    }

    fn signed_in(conn: &Connection) {
        auth_core::create_session(conn, "password", "127.0.0.1", "test", NOW).unwrap();
        auth_core::create_session(conn, "oidc", "127.0.0.1", "test", NOW).unwrap();
        auth_core::trust_device(conn, NOW, None).unwrap();
    }

    fn trusted_devices(conn: &Connection) -> usize {
        match db::get_config_value(conn, "auth_trusted_devices").unwrap() {
            Some(serde_json::Value::Array(items)) => items.len(),
            _ => 0,
        }
    }

    #[test]
    fn reset_password_sets_it_and_signs_everyone_out() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.lock();
        signed_in(&conn);
        let new = "a brand new passphrase";
        let message = run(&conn, "reset-password", &env(), answers(&[new, new]), NOW).unwrap();
        assert_eq!(message, "Password reset. Every session was signed out.");
        let stored = auth_core::stored_hash(&conn).unwrap();
        assert!(
            auth_core::verify_stored(stored.as_deref(), new, auth_core::HashCost::cheapest())
                .verified
        );
        assert!(auth_core::list_sessions(&conn).unwrap().is_empty());
        assert_eq!(trusted_devices(&conn), 0);
    }

    #[test]
    fn reset_password_refuses_a_short_or_mismatched_password() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.lock();
        signed_in(&conn);
        let short = run(&conn, "reset-password", &env(), answers(&["short"]), NOW).unwrap_err();
        assert!(short.starts_with("Use at least 12 characters"), "{short}");
        let mismatch = run(
            &conn,
            "reset-password",
            &env(),
            answers(&["a brand new passphrase", "a different passphrase"]),
            NOW,
        )
        .unwrap_err();
        assert_eq!(
            mismatch,
            "The two passwords did not match. Nothing changed."
        );
        assert!(!auth_core::owner_claimed(&conn).unwrap());
        assert_eq!(auth_core::list_sessions(&conn).unwrap().len(), 2);
    }

    #[test]
    fn revoke_sessions_signs_out_every_session_and_browser() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.lock();
        signed_in(&conn);
        let message = run(&conn, "revoke-sessions", &env(), no_prompt, NOW).unwrap();
        assert_eq!(message, "Signed out 2 session(s).");
        assert!(auth_core::list_sessions(&conn).unwrap().is_empty());
        assert_eq!(trusted_devices(&conn), 0);
    }

    #[test]
    fn disable_oidc_removes_the_provider_and_its_sessions() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.lock();
        signed_in(&conn);
        oidc_config::save(
            &conn,
            &oidc_config::NewConfig {
                display_name: "Pocket ID",
                issuer: "https://id.example.com",
                client_id: "activsync",
                client_secret: Some("secret"),
                scopes: "openid",
                auto_redirect: false,
            },
        )
        .unwrap();
        let message = run(&conn, "disable-oidc", &env(), no_prompt, NOW).unwrap();
        assert_eq!(
            message,
            "Single sign-on removed. Sign in with your password."
        );
        assert!(oidc_config::load(&conn).unwrap().is_none());
        let methods: Vec<String> = auth_core::list_sessions(&conn)
            .unwrap()
            .into_iter()
            .map(|s| s.method)
            .collect();
        assert_eq!(methods, ["password"]);
    }

    #[test]
    fn status_reports_each_sign_in_method_without_secrets() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.lock();
        signed_in(&conn);
        oidc_config::save(
            &conn,
            &oidc_config::NewConfig {
                display_name: "Pocket ID",
                issuer: "https://id.example.com",
                client_id: "activsync",
                client_secret: Some("do-not-print"),
                scopes: "openid",
                auto_redirect: false,
            },
        )
        .unwrap();
        let status = run(&conn, "status", &env(), no_prompt, NOW).unwrap();
        assert_eq!(
            status,
            "Owner claimed:        no\n\
             Authentication:       on\n\
             Single sign-on:       Pocket ID (https://id.example.com), not linked\n\
             Proxy header:         off\n\
             Active sessions:      2"
        );
        let disabled = Environment {
            auth_disabled: true,
            ..env()
        };
        let status = run(&conn, "status", &disabled, no_prompt, NOW).unwrap();
        assert!(status.contains("Authentication:       DISABLED"));
    }

    #[test]
    fn an_unknown_command_prints_the_usage() {
        let db = Db::open_in_memory().unwrap();
        let err = run(&db.lock(), "nope", &env(), no_prompt, NOW).unwrap_err();
        assert!(err.contains("reset-password"));
        assert!(err.contains("Usage: activsync-auth <command>"));
    }
}
