//! Postgres' errors, cut down to their SQLSTATE and a sentence written for it. Postgres' own
//! message, detail and hint never pass through: they can quote values ("invalid input syntax for
//! type integer: \"kendall@acme.example\""), masked or hidden ones included.

use super::protocol::{ErrorCode, ReplyError};

/// A sentence for a SQLSTATE: the code's own where it matters, else its class's.
pub fn describe(sqlstate: &str) -> String {
    let specific = match sqlstate {
        "42601" => Some("The query has a syntax error"),
        "42501" => Some("The database refused the query: the source's role may not read that"),
        "42703" => Some("A column in the query doesn't exist"),
        "42P01" => Some("A table in the query doesn't exist"),
        "42883" => {
            Some("A function or operator in the query doesn't exist, or doesn't take those types")
        }
        "42803" => Some("A column must appear in GROUP BY or be used in an aggregate"),
        "42702" => Some("A column in the query is ambiguous: qualify it with its table"),
        "42804" => Some("Two values in the query have types that don't match"),
        "42P10" => Some("An ORDER BY or GROUP BY position is out of range"),
        "57014" => Some("The query took too long, so it was stopped"),
        "25006" => Some("Only reads are allowed: this source is read-only"),
        "22012" => Some("The query divided by zero"),
        "22P02" => Some("A value in the query isn't valid for its type"),
        "22003" => Some("A number in the query is out of range"),
        "22007" | "22008" => Some("A date or time in the query isn't valid"),
        "21000" => Some("A subquery returned more than one row where one was expected"),
        "28P01" | "28000" => Some("The database refused the source's credentials"),
        "3D000" => Some("The database named in the source doesn't exist"),
        "3F000" => Some("A schema of the source doesn't exist"),
        "53300" => Some("The database has too many connections right now"),
        "55P03" => Some("A table the query reads is locked, so the query gave up"),
        "40001" | "40P01" => {
            Some("The database canceled the query because of other work. Try again")
        }
        _ => None,
    };
    let text = specific.unwrap_or_else(|| match sqlstate.get(..2).unwrap_or("") {
        "08" => "The connection to the database failed",
        "0A" => "The database doesn't support something in the query",
        "21" => "A subquery returned more rows than expected",
        "22" => "The query failed on a value it couldn't use",
        "25" => "The query can't run in a read-only transaction",
        "28" => "The database refused the source's credentials",
        "40" => "The database canceled the query. Try again",
        "42" => "The query isn't valid",
        "53" => "The database is short of resources right now",
        "54" => "The query is beyond one of the database's limits",
        "55" => "The database isn't in a state to run the query",
        "57" => "The database stopped the query",
        "58" | "XX" => "The database had an internal error",
        _ => "The database refused the query",
    });
    format!("{text} (SQLSTATE {sqlstate}).")
}

/// A sqlx error as a reply. Database errors keep their SQLSTATE only; connection problems say
/// what failed without anything the database said.
pub fn from_sqlx(error: &sqlx::Error) -> ReplyError {
    match error {
        sqlx::Error::Database(db) => {
            let sqlstate = db.code().map(|code| code.to_string()).unwrap_or_default();
            let code = match sqlstate.get(..2).unwrap_or("") {
                "08" | "28" | "3D" | "53" => ErrorCode::Unreachable,
                _ if sqlstate == "57014" => ErrorCode::Timeout,
                _ => ErrorCode::QueryFailed,
            };
            ReplyError {
                code,
                message: describe(if sqlstate.is_empty() {
                    "XX000"
                } else {
                    &sqlstate
                }),
                sqlstate: (!sqlstate.is_empty()).then_some(sqlstate),
            }
        }
        sqlx::Error::PoolTimedOut => ReplyError::new(
            ErrorCode::Unreachable,
            "The database didn't answer in time, so no connection could be opened.",
        ),
        sqlx::Error::Io(_)
        | sqlx::Error::Tls(_)
        | sqlx::Error::Protocol(_)
        | sqlx::Error::PoolClosed => ReplyError::new(
            ErrorCode::Unreachable,
            "The database can't be reached: check its host, port and SSL setting.",
        ),
        sqlx::Error::Configuration(_) => ReplyError::new(
            ErrorCode::Unreachable,
            "The source's connection settings can't be used.",
        ),
        _ => ReplyError::new(ErrorCode::Internal, "The query failed in the runner."),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn says_what_failed_without_the_database_words() {
        assert_eq!(
            describe("42703"),
            "A column in the query doesn't exist (SQLSTATE 42703)."
        );
        assert_eq!(
            describe("22P02"),
            "A value in the query isn't valid for its type (SQLSTATE 22P02)."
        );
        assert_eq!(
            describe("22023"),
            "The query failed on a value it couldn't use (SQLSTATE 22023)."
        );
        assert_eq!(
            describe("ZZ999"),
            "The database refused the query (SQLSTATE ZZ999)."
        );
        assert_eq!(
            describe("57014"),
            "The query took too long, so it was stopped (SQLSTATE 57014)."
        );
    }
}
