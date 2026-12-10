//! The PostgreSQL connector (contracts/data-sources.md): the connection test, introspection, and
//! queries. Every query runs inside `BEGIN READ ONLY` with a statement timeout, passes the column
//! check first (checker.rs), reads its rows through a cursor so the database stops at the row
//! cap, masks what the check says, and is rolled back.
//!
//! Every call to the database goes through `sqlx::Executor`'s methods (the helpers below), whose
//! futures are boxed and Send: sqlx's generic query methods trip the compiler's check that a
//! spawned future is Send for every lifetime.

use super::checker::{self, Catalog, CatalogColumn, CatalogTable, Level, Options};
use super::errors::from_sqlx;
use super::mask::Mask;
use super::protocol::{
    Access, Connection, Enforcement, ErrorCode, QuerySpec, ReplyError, SourceSpec, SslMode,
    TableRules,
};
use futures::FutureExt;
use serde_json::{Value, json};
use sqlx::pool::PoolConnection;
use sqlx::postgres::{
    PgArguments, PgConnectOptions, PgConnection, PgPool, PgPoolOptions, PgRow, PgSslMode,
};
use sqlx::query::Query;
use sqlx::{
    AssertSqlSafe, Column, ConnectOptions, Decode, Executor, Postgres as Pg, Row, Type, TypeInfo,
    ValueRef,
};
use std::collections::HashMap;
use std::net::IpAddr;
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// The most rows a query returns.
pub const MAX_ROWS: usize = 1_000;
/// The most bytes of values (their text, in UTF-8) a query returns.
pub const MAX_BYTES: usize = 1 << 20;
/// Each statement's limit (`statement_timeout`).
pub const STATEMENT_TIMEOUT_MS: u64 = 15_000;
/// The whole query's limit, connecting included.
pub const QUERY_TIMEOUT: Duration = Duration::from_secs(20);
/// The connection test's and the introspection's.
pub const TEST_TIMEOUT: Duration = Duration::from_secs(25);
/// Connections a runner keeps to one source.
const POOL_SIZE: u32 = 2;
/// Tables and columns an introspection reports at most.
const MAX_TABLES: usize = 500;
const MAX_COLUMNS: usize = 10_000;
const FETCH_BATCH: usize = 100;
const CURSOR: &str = "otterflo_rows";

/// The session settings every connection starts with, on top of each transaction's own.
const SESSION: [(&str, &str); 5] = [
    ("default_transaction_read_only", "on"),
    ("statement_timeout", "15000"),
    ("lock_timeout", "2000"),
    ("idle_in_transaction_session_timeout", "30000"),
    // Backslashes in '…' are plain characters, as the check's parser reads them.
    ("standard_conforming_strings", "on"),
];

struct Pooled {
    fingerprint: Vec<u8>,
    pool: PgPool,
    used: Instant,
}

/// Connections by source, reused while a source's settings stay the same.
pub struct Postgres {
    pools: Mutex<HashMap<String, Pooled>>,
    allow_private: bool,
}

fn fingerprint(connection: &Connection) -> Vec<u8> {
    let text = format!(
        "{}\u{0}{}\u{0}{}\u{0}{}\u{0}{}\u{0}{:?}",
        connection.host,
        connection.port,
        connection.database,
        connection.user,
        connection.password.as_deref().unwrap_or(""),
        connection.ssl_mode
    );
    aws_lc_rs::digest::digest(&aws_lc_rs::digest::SHA256, text.as_bytes())
        .as_ref()
        .to_vec()
}

/// A name as an SQL identifier, quoted.
pub fn quote_ident(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

/// Database role and schema names the setup script makes: `otterflo_support`.
pub fn valid_role(name: &str) -> bool {
    let mut chars = name.chars();
    chars
        .next()
        .is_some_and(|c| c.is_ascii_lowercase() || c == '_')
        && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
        && name.len() <= 63
}

/// Why a host on a private network is refused (contracts/data-sources.md, `ALLOW_PRIVATE_SOURCES`),
/// and the way that works: a runner on that network, which reaches it and dials out. The web app
/// knows the refusal by its first two sentences (apps/web/src/features/sources/private-host.ts).
fn private_refusal(host: &str) -> String {
    format!(
        "{host} is on a private network. This server doesn't allow sources on private networks: run the Otterflo runner on a machine that can reach the database, and connect it from there."
    )
}

fn unreachable(message: impl Into<String>) -> ReplyError {
    ReplyError::new(ErrorCode::Unreachable, message)
}

fn internal(message: impl Into<String>) -> ReplyError {
    ReplyError::new(ErrorCode::Internal, message)
}

fn db(error: sqlx::Error) -> ReplyError {
    from_sqlx(&error)
}

// --- calls to the database ------------------------------------------------------------------

async fn execute(c: &mut PgConnection, sql: &str) -> Result<(), ReplyError> {
    Executor::execute(&mut *c, sqlx::raw_sql(AssertSqlSafe(sql)))
        .await
        .map(|_| ())
        .map_err(db)
}

/// Rows in text format (the simple protocol): values as Postgres prints them.
async fn text_rows(c: &mut PgConnection, sql: &str) -> Result<Vec<PgRow>, ReplyError> {
    Executor::fetch_all(&mut *c, sqlx::raw_sql(AssertSqlSafe(sql)))
        .await
        .map_err(db)
}

async fn rows(
    c: &mut PgConnection,
    query: Query<'_, Pg, PgArguments>,
) -> Result<Vec<PgRow>, ReplyError> {
    Executor::fetch_all(&mut *c, query).await.map_err(db)
}

async fn row(c: &mut PgConnection, query: Query<'_, Pg, PgArguments>) -> Result<PgRow, ReplyError> {
    Executor::fetch_one(&mut *c, query).await.map_err(db)
}

async fn maybe_row(
    c: &mut PgConnection,
    query: Query<'_, Pg, PgArguments>,
) -> Result<Option<PgRow>, ReplyError> {
    Executor::fetch_optional(&mut *c, query).await.map_err(db)
}

fn get<'r, T: Decode<'r, Pg> + Type<Pg>>(row: &'r PgRow, index: usize) -> Result<T, ReplyError> {
    row.try_get(index).map_err(db)
}

/// Runs `work` on a thread with a large stack: the check walks the query's tree, and a long
/// expression can nest deeply before the check refuses it.
async fn on_big_stack<T: Send + 'static>(
    work: impl FnOnce() -> T + Send + 'static,
) -> Result<T, ReplyError> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    std::thread::Builder::new()
        .name("otterflo-sql-check".into())
        .stack_size(32 << 20)
        .spawn(move || {
            let _ = sender.send(work());
        })
        .map_err(|_| internal("The runner couldn't start the query check."))?;
    receiver
        .await
        .map_err(|_| internal("The query check stopped unexpectedly."))
}

impl Postgres {
    pub fn new(allow_private: bool) -> Postgres {
        Postgres {
            pools: Mutex::new(HashMap::new()),
            allow_private,
        }
    }

    /// The source's pool: the one it has while its settings stay the same, else a new one.
    async fn pool(&self, source: &SourceSpec) -> Result<PgPool, ReplyError> {
        let connection = &source.connection;
        let print = fingerprint(connection);
        {
            let mut pools = self.pools.lock().unwrap();
            // Pools nobody used for five minutes go.
            pools.retain(|_, pooled| pooled.used.elapsed() < Duration::from_secs(300));
            if let Some(pooled) = pools.get_mut(&source.id)
                && pooled.fingerprint == print
            {
                pooled.used = Instant::now();
                return Ok(pooled.pool.clone());
            }
        }
        let host = self.address(connection).await?;
        let options = PgConnectOptions::new_without_pgpass()
            .host(&host)
            .port(connection.port)
            .database(&connection.database)
            .username(&connection.user)
            // Never a password from the runner's own environment.
            .password(connection.password.as_deref().unwrap_or(""))
            .ssl_mode(match connection.ssl_mode {
                SslMode::Disable => PgSslMode::Disable,
                SslMode::Prefer => PgSslMode::Prefer,
                SslMode::Require => PgSslMode::Require,
            })
            .application_name("otterflo")
            .statement_cache_capacity(0)
            .options(SESSION)
            // Queries are the asker's: they never go to the runner's log.
            .disable_statement_logging();
        let pool = PgPoolOptions::new()
            .max_connections(POOL_SIZE)
            .min_connections(0)
            .acquire_timeout(Duration::from_secs(8))
            .idle_timeout(Duration::from_secs(60))
            .max_lifetime(Duration::from_secs(1_800))
            .test_before_acquire(true)
            .connect_lazy_with(options);
        self.pools.lock().unwrap().insert(
            source.id.clone(),
            Pooled {
                fingerprint: print,
                pool: pool.clone(),
                used: Instant::now(),
            },
        );
        Ok(pool)
    }

    /// The host to connect to. With private sources off, the address it resolves to, checked,
    /// so the name can't point somewhere private between the check and the connection.
    async fn address(&self, connection: &Connection) -> Result<String, ReplyError> {
        if self.allow_private {
            return Ok(connection.host.clone());
        }
        let host = connection
            .host
            .trim_start_matches('[')
            .trim_end_matches(']');
        let addresses: Vec<IpAddr> = match host.parse::<IpAddr>() {
            Ok(address) => vec![address],
            Err(_) => tokio::net::lookup_host((host, connection.port))
                .await
                .map_err(|_| unreachable(format!("The address of {host} could not be found.")))?
                .map(|address| address.ip())
                .collect(),
        };
        let Some(first) = addresses.first() else {
            return Err(unreachable(format!(
                "The address of {host} could not be found."
            )));
        };
        if host.contains('%')
            || addresses
                .iter()
                .any(|address| crate::endpoints::is_private(*address))
        {
            return Err(unreachable(private_refusal(host)));
        }
        Ok(first.to_string())
    }

    /// One of the source's connections, in `BEGIN READ ONLY`, with the time left of `limit`.
    /// Every caller ends it with `finish`.
    async fn begin(
        &self,
        source: &SourceSpec,
        limit: Duration,
    ) -> Result<(PoolConnection<Pg>, Duration), ReplyError> {
        let pool = self.pool(source).await?;
        let started = Instant::now();
        let mut connection = tokio::time::timeout(limit, pool.acquire())
            .await
            .map_err(|_| unreachable("The database didn't answer in time."))?
            .map_err(db)?;
        if let Err(error) = execute(&mut connection, "BEGIN READ ONLY").await {
            connection.close_on_drop();
            return Err(error);
        }
        Ok((connection, limit.saturating_sub(started.elapsed())))
    }

    /// What the API needs to decide a source's status: is the role read-only, and can it write
    /// anywhere, directly or through its roles. Under database roles, each audience role too.
    pub async fn test(&self, source: &SourceSpec, roles: &[String]) -> Result<Value, ReplyError> {
        let roles: Vec<String> = roles
            .iter()
            .filter(|role| valid_role(role))
            .cloned()
            .collect();
        let (mut connection, left) = self.begin(source, TEST_TIMEOUT).await?;
        let ended = guarded(left, test_body(&mut connection, roles)).await;
        finish(&mut connection, ended, TEST_TIMEOUT).await
    }

    /// The tables and views of the source's schemas, with their columns.
    pub async fn introspect(&self, source: &SourceSpec) -> Result<Value, ReplyError> {
        let schemas = source.schemas.clone();
        let (mut connection, left) = self.begin(source, TEST_TIMEOUT).await?;
        let ended = guarded(left, introspect_body(&mut connection, schemas)).await;
        finish(&mut connection, ended, TEST_TIMEOUT).await
    }

    /// Runs a query as the asker's audience: the check, then the rows, masked.
    pub async fn query(
        &self,
        source: &SourceSpec,
        spec: &QuerySpec,
        limit: Duration,
    ) -> Result<Value, ReplyError> {
        let started = Instant::now();
        let sql = spec.sql.clone();
        let (parsed, relations) = on_big_stack(move || {
            checker::parse(&sql).map(|parsed| {
                let relations = parsed.relations();
                (parsed, relations)
            })
        })
        .await?
        .map_err(rejected)?;

        let (search, role) = match source.enforcement {
            Enforcement::Checker => (source.schemas.clone(), None),
            Enforcement::Database => {
                let Some(role) = spec
                    .audience
                    .db_role
                    .clone()
                    .filter(|role| valid_role(role))
                else {
                    return Err(roles_missing(&spec.audience.name, None));
                };
                (vec![role.clone()], Some(role))
            }
        };
        if search.is_empty() {
            return Err(ReplyError::new(
                ErrorCode::QueryFailed,
                "This source has no schema to read.",
            ));
        }
        let work = QueryWork {
            parsed,
            options: Options {
                schemas: search.clone(),
                qualified_tables: role.is_none(),
            },
            names: relations.into_iter().map(|(_, table)| table).collect(),
            rules_schema: role
                .as_ref()
                .map(|_| source.schemas.first().cloned().unwrap_or_default()),
            search,
            role,
            tables: spec.tables.clone(),
            max_rows: spec.max_rows.clamp(1, MAX_ROWS),
            text: spec
                .sql
                .trim_end()
                .trim_end_matches(';')
                .trim_end()
                .to_string(),
            audience: spec.audience.name.clone(),
            started,
        };
        let (mut connection, left) = self.begin(source, limit).await?;
        let ended = guarded(left, query_body(&mut connection, work)).await;
        finish(&mut connection, ended, limit).await
    }
}

fn rejected(error: checker::Rejected) -> ReplyError {
    ReplyError::new(ErrorCode::Rejected, error.0)
}

fn roles_missing(audience: &str, sqlstate: Option<String>) -> ReplyError {
    ReplyError {
        code: ErrorCode::QueryFailed,
        message: format!(
            "The database roles for {audience} aren't set up. Run the setup script again."
        ),
        sqlstate,
    }
}

// --- inside the read-only transaction --------------------------------------------------------

/// The connection test's queries.
async fn test_body(c: &mut PgConnection, roles: Vec<String>) -> Result<Value, ReplyError> {
    let read_only: String = get(
        &row(
            c,
            sqlx::query("SELECT current_setting('transaction_read_only')"),
        )
        .await?,
        0,
    )?;
    let about = row(c, sqlx::query("SELECT current_user::text, current_setting('server_version'), current_setting('server_version_num')::int")).await?;
    let (user, version, version_num): (String, String, i32) =
        (get(&about, 0)?, get(&about, 1)?, get(&about, 2)?);
    let attributes = maybe_row(c, sqlx::query("SELECT rolsuper, rolreplication, rolbypassrls, rolcreatedb, rolcreaterole FROM pg_catalog.pg_roles WHERE rolname = current_user")).await?;
    let flag = |index: usize| -> Result<bool, ReplyError> {
        attributes
            .as_ref()
            .map(|row| get(row, index))
            .unwrap_or(Ok(false))
    };
    let writable =
        names_of(rows(c, sqlx::query(WRITABLE_SQL).bind(Option::<String>::None)).await?)?;
    let create_database: bool = get(
        &row(
            c,
            sqlx::query("SELECT has_database_privilege(current_database(), 'CREATE')"),
        )
        .await?,
        0,
    )?;
    let create_schemas = names_of(rows(c, sqlx::query("SELECT nspname::text FROM pg_catalog.pg_namespace WHERE has_schema_privilege(oid, 'CREATE') AND nspname <> 'information_schema' AND nspname NOT LIKE 'pg\\_%' ORDER BY 1")).await?)?;
    let mut checked_roles = Vec::new();
    for role in &roles {
        let found = maybe_row(
            c,
            sqlx::query(if version_num >= 160_000 {
                "SELECT rolsuper, pg_has_role(current_user, oid, 'SET') FROM pg_catalog.pg_roles WHERE rolname = $1"
            } else {
                "SELECT rolsuper, pg_has_role(current_user, oid, 'MEMBER') FROM pg_catalog.pg_roles WHERE rolname = $1"
            })
            .bind(role),
        )
        .await?;
        let (superuser, can_set): (bool, bool) = match &found {
            Some(row) => (get(row, 0)?, get(row, 1)?),
            None => (false, false),
        };
        let role_writable = match &found {
            Some(_) => {
                names_of(rows(c, sqlx::query(WRITABLE_SQL).bind(Some(role.clone()))).await?)?
            }
            None => Vec::new(),
        };
        let schema = maybe_row(c, sqlx::query("SELECT obj_description(n.oid, 'pg_namespace'), (SELECT count(*) FROM pg_catalog.pg_class v WHERE v.relnamespace = n.oid AND v.relkind = 'v') FROM pg_catalog.pg_namespace n WHERE n.nspname = $1").bind(role)).await?;
        let schema = match &schema {
            Some(row) => {
                json!({ "exists": true, "comment": get::<Option<String>>(row, 0)?, "views": get::<i64>(row, 1)? })
            }
            None => json!({ "exists": false, "comment": null, "views": 0 }),
        };
        checked_roles.push(json!({
            "role": role,
            "exists": found.is_some(),
            "superuser": superuser,
            "canSet": can_set,
            "writable": { "count": role_writable.len(), "tables": role_writable.iter().take(5).collect::<Vec<_>>() },
            "schema": schema,
        }));
    }
    Ok(json!({
        "serverVersion": version,
        "user": user,
        "transactionReadOnly": read_only == "on",
        "superuser": flag(0)?,
        "replication": flag(1)?,
        "bypassRls": flag(2)?,
        "createDb": flag(3)?,
        "createRole": flag(4)?,
        "writable": { "count": writable.len(), "tables": writable.iter().take(5).collect::<Vec<_>>() },
        "create": { "database": create_database, "schemas": create_schemas },
        "roles": checked_roles,
    }))
}

fn names_of(rows: Vec<PgRow>) -> Result<Vec<String>, ReplyError> {
    rows.iter().map(|row| get(row, 0)).collect()
}

/// The introspection's query.
async fn introspect_body(c: &mut PgConnection, schemas: Vec<String>) -> Result<Value, ReplyError> {
    let found = rows(c, sqlx::query(INTROSPECT_SQL).bind(&schemas)).await?;
    let mut tables: Vec<Value> = Vec::new();
    let mut truncated = false;
    let mut current: Option<(String, String)> = None;
    for (columns, found) in found.iter().enumerate() {
        let (schema, name, kind): (String, String, String) =
            (get(found, 0)?, get(found, 1)?, get(found, 2)?);
        if current.as_ref() != Some(&(schema.clone(), name.clone())) {
            if tables.len() >= MAX_TABLES {
                truncated = true;
                break;
            }
            current = Some((schema.clone(), name.clone()));
            tables.push(json!({
                "schema": schema,
                "name": name,
                "kind": match kind.as_str() { "v" => "view", "m" => "materialized_view", "f" => "foreign_table", _ => "table" },
                "rows": get::<i64>(found, 3)?,
                "columns": [],
            }));
        }
        if columns >= MAX_COLUMNS {
            truncated = true;
            break;
        }
        let column = json!({
            "name": get::<String>(found, 4)?,
            "type": get::<String>(found, 5)?,
            "nullable": get::<bool>(found, 6)?,
            "primaryKey": get::<bool>(found, 7)?,
        });
        if let Some(Value::Array(list)) = tables.last_mut().and_then(|t| t.get_mut("columns")) {
            list.push(column);
        }
    }
    Ok(json!({ "tables": tables, "truncated": truncated }))
}

/// What a query needs inside its transaction.
struct QueryWork {
    parsed: checker::Parsed,
    options: Options,
    /// The tables the query names, to look up.
    names: Vec<String>,
    /// The schemas it reads: the source's, or the audience's view schema.
    search: Vec<String>,
    /// The audience's role, under database roles.
    role: Option<String>,
    /// Under database roles, the schema the rules are kept under (the source's own).
    rules_schema: Option<String>,
    tables: Vec<TableRules>,
    max_rows: usize,
    text: String,
    audience: String,
    started: Instant,
}

/// A query: the audience's role and search path, the live columns, the check, then the rows
/// through a cursor.
async fn query_body(c: &mut PgConnection, work: QueryWork) -> Result<Value, ReplyError> {
    let QueryWork {
        parsed,
        options,
        names,
        search,
        role,
        rules_schema,
        tables,
        max_rows,
        text,
        audience,
        started,
    } = work;
    let mut setup = format!(
        "SET LOCAL statement_timeout = {STATEMENT_TIMEOUT_MS}; SET LOCAL lock_timeout = 2000; SET LOCAL search_path = {};",
        search
            .iter()
            .map(|schema| quote_ident(schema))
            .collect::<Vec<_>>()
            .join(", ")
    );
    if let Some(role) = &role {
        setup.push_str(&format!(" SET LOCAL ROLE {};", quote_ident(role)));
    }
    if let Err(error) = execute(c, &setup).await {
        return Err(match (&role, error.sqlstate.as_deref()) {
            (Some(_), Some("22023" | "42501" | "42704")) => {
                roles_missing(&audience, error.sqlstate)
            }
            _ => error,
        });
    }

    // The live columns of every table the query names, as Postgres will resolve them.
    let live = rows(c, sqlx::query(LIVE_COLUMNS_SQL).bind(&search).bind(&names)).await?;
    let live = live
        .iter()
        .map(|row| Ok((get(row, 0)?, get(row, 1)?, get(row, 2)?)))
        .collect::<Result<Vec<(String, String, String)>, ReplyError>>()?;
    let catalog = catalog_of(live, &tables, rules_schema.as_deref());
    let checked = on_big_stack(move || checker::check(&parsed, &catalog, &options))
        .await?
        .map_err(rejected)?;

    // One statement over the extended protocol, which takes no more than one.
    let declare = format!("DECLARE {CURSOR} NO SCROLL CURSOR FOR {text}");
    Executor::execute(
        &mut *c,
        sqlx::query(AssertSqlSafe(declare)).persistent(false),
    )
    .await
    .map_err(db)?;
    read_rows(c, &checked.masks, max_rows, started).await
}

/// Reads the cursor in batches until the row or byte cap, masking as the check said.
async fn read_rows(
    c: &mut PgConnection,
    masks: &[Option<Mask>],
    max_rows: usize,
    started: Instant,
) -> Result<Value, ReplyError> {
    let mut columns: Option<Vec<Value>> = None;
    let mut out: Vec<Value> = Vec::new();
    let mut bytes = 0usize;
    let mut truncated_by: Option<&str> = None;
    'fetching: loop {
        let wanted = (max_rows + 1 - out.len()).min(FETCH_BATCH);
        // The simple protocol: every value comes as Postgres prints it, which is what masks read.
        let batch = text_rows(c, &format!("FETCH FORWARD {wanted} FROM {CURSOR}")).await?;
        let ended = batch.len() < wanted;
        for row in batch {
            if row.columns().len() != masks.len() {
                // Never return a column the check didn't place.
                return Err(internal(
                    "The query's columns didn't match the check, so nothing was returned.",
                ));
            }
            if columns.is_none() {
                columns = Some(
                    row.columns()
                        .iter()
                        .zip(masks)
                        .map(|(column, mask)| {
                            json!({ "name": column.name(), "type": column.type_info().name().to_ascii_lowercase(), "masked": mask.is_some() })
                        })
                        .collect(),
                );
            }
            if out.len() == max_rows {
                truncated_by = Some("rows");
                break 'fetching;
            }
            let mut values = Vec::with_capacity(masks.len());
            let mut size = 0usize;
            for (index, mask) in masks.iter().enumerate() {
                let raw = row.try_get_raw(index).map_err(db)?;
                let value = if raw.is_null() {
                    Value::Null
                } else {
                    let type_name = raw.type_info().name().to_string();
                    let text = raw
                        .as_str()
                        .map_err(|_| internal("A value couldn't be read as text."))?;
                    match mask {
                        Some(mask) => Value::String(mask.apply(text)),
                        None => json_value(&type_name, text),
                    }
                };
                size += match &value {
                    Value::String(s) => s.len(),
                    Value::Null => 0,
                    other => other.to_string().len(),
                };
                values.push(value);
            }
            if bytes + size > MAX_BYTES {
                truncated_by = Some("bytes");
                break 'fetching;
            }
            bytes += size;
            out.push(Value::Array(values));
        }
        if ended {
            break;
        }
    }
    let columns = columns.unwrap_or_else(|| {
        masks
            .iter()
            .map(|mask| json!({ "name": null, "type": null, "masked": mask.is_some() }))
            .collect()
    });
    Ok(json!({
        "columns": columns,
        "rowCount": out.len(),
        "rows": out,
        "truncated": truncated_by.is_some(),
        "truncatedBy": truncated_by,
        "elapsedMs": started.elapsed().as_millis() as u64,
    }))
}

enum Ended<T> {
    Done(Result<T, ReplyError>),
    TimedOut,
    Panicked,
}

/// Runs a transaction's work within the time left, catching a panic.
async fn guarded<T>(
    left: Duration,
    work: impl std::future::Future<Output = Result<T, ReplyError>>,
) -> Ended<T> {
    match tokio::time::timeout(left, std::panic::AssertUnwindSafe(work).catch_unwind()).await {
        Err(_) => Ended::TimedOut,
        Ok(Err(_)) => Ended::Panicked,
        Ok(Ok(result)) => Ended::Done(result),
    }
}

/// Rolls the transaction back. A connection whose rollback failed, that ran out of time or whose
/// work panicked is closed rather than reused, so none goes back to the pool in a transaction.
async fn finish<T>(
    connection: &mut PoolConnection<Pg>,
    ended: Ended<T>,
    limit: Duration,
) -> Result<T, ReplyError> {
    match ended {
        Ended::TimedOut => {
            connection.close_on_drop();
            Err(ReplyError::new(
                ErrorCode::Timeout,
                format!(
                    "The query took longer than {} seconds, so it was stopped.",
                    limit.as_secs()
                ),
            ))
        }
        Ended::Panicked => {
            connection.close_on_drop();
            Err(internal("The runner failed while it ran the query."))
        }
        Ended::Done(result) => {
            if execute(connection, "ROLLBACK").await.is_err() {
                connection.close_on_drop();
            }
            result
        }
    }
}

/// A visible value as JSON: numbers, booleans and JSON as themselves, everything else as text.
fn json_value(type_name: &str, text: &str) -> Value {
    match type_name {
        "INT2" | "INT4" | "INT8" | "OID" => text
            .parse::<i64>()
            .map(Value::from)
            .unwrap_or_else(|_| text.into()),
        "FLOAT4" | "FLOAT8" => text
            .parse::<f64>()
            .ok()
            .and_then(serde_json::Number::from_f64)
            .map(Value::Number)
            .unwrap_or_else(|| text.into()),
        "BOOL" => Value::Bool(text == "t"),
        "JSON" | "JSONB" => serde_json::from_str(text).unwrap_or_else(|_| text.into()),
        _ => text.into(),
    }
}

/// The check's catalog: the live columns, with the asker's level for each. Under database roles
/// the tables are the audience's views, and their rules are kept under the source's own schema.
fn catalog_of(
    live: Vec<(String, String, String)>,
    tables: &[TableRules],
    rules_schema: Option<&str>,
) -> Catalog {
    let mut catalog = Catalog::default();
    for (schema, table, column) in live {
        let logical = rules_schema.unwrap_or(schema.as_str());
        let level = tables
            .iter()
            .find(|rules| rules.schema == logical && rules.table == table)
            .and_then(|rules| rules.columns.get(&column))
            .map(|rule| match rule.access {
                Access::Visible => Level::Visible,
                Access::Masked => Level::Masked(rule.mask.unwrap_or(Mask::Full)),
            })
            .unwrap_or(Level::Hidden);
        let index = match catalog
            .tables
            .iter()
            .position(|t| t.schema == schema && t.name == table)
        {
            Some(index) => index,
            None => {
                catalog.tables.push(CatalogTable {
                    schema: schema.clone(),
                    name: table.clone(),
                    columns: Vec::new(),
                });
                catalog.tables.len() - 1
            }
        };
        catalog.tables[index].columns.push(CatalogColumn {
            name: column,
            level,
        });
    }
    catalog
}

/// Tables (and views) the current role, or the role in $1, can change: INSERT, UPDATE, DELETE or
/// TRUNCATE on the table or any of its columns, directly or through its roles.
const WRITABLE_SQL: &str = "
SELECT n.nspname::text || '.' || c.relname::text
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f')
  AND n.nspname <> 'information_schema' AND n.nspname NOT LIKE 'pg\\_%'
  AND (
    CASE WHEN $1::text IS NULL THEN
      has_table_privilege(c.oid, 'INSERT') OR has_table_privilege(c.oid, 'UPDATE')
      OR has_table_privilege(c.oid, 'DELETE') OR has_table_privilege(c.oid, 'TRUNCATE')
      OR has_any_column_privilege(c.oid, 'INSERT') OR has_any_column_privilege(c.oid, 'UPDATE')
    ELSE
      has_table_privilege($1::text, c.oid, 'INSERT') OR has_table_privilege($1::text, c.oid, 'UPDATE')
      OR has_table_privilege($1::text, c.oid, 'DELETE') OR has_table_privilege($1::text, c.oid, 'TRUNCATE')
      OR has_any_column_privilege($1::text, c.oid, 'INSERT') OR has_any_column_privilege($1::text, c.oid, 'UPDATE')
    END
  )
ORDER BY 1";

const INTROSPECT_SQL: &str = "
SELECT n.nspname::text, c.relname::text, c.relkind::text, GREATEST(c.reltuples, 0)::bigint,
       a.attname::text, format_type(a.atttypid, a.atttypmod), NOT a.attnotnull,
       COALESCE(a.attnum = ANY (i.indkey::int2[]), false)
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
LEFT JOIN pg_catalog.pg_index i ON i.indrelid = c.oid AND i.indisprimary
WHERE n.nspname = ANY ($1) AND c.relkind IN ('r', 'p', 'v', 'm', 'f') AND c.relname NOT LIKE 'pg\\_%'
ORDER BY array_position($1, n.nspname::text), c.relname, a.attnum";

/// The columns of the relations a query names, in the schemas it reads.
const LIVE_COLUMNS_SQL: &str = "
SELECT n.nspname::text, c.relname::text, a.attname::text
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
WHERE n.nspname = ANY ($1) AND c.relname = ANY ($2) AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
  AND c.relname NOT LIKE 'pg\\_%'
ORDER BY n.nspname, c.relname, a.attnum";

#[cfg(test)]
mod tests {
    use super::super::protocol::ColumnRule;
    use super::*;
    use std::collections::BTreeMap;

    fn connection(host: &str) -> Connection {
        Connection {
            host: host.into(),
            port: 5432,
            database: "prod".into(),
            user: "otterflo_reader".into(),
            password: None,
            ssl_mode: SslMode::Prefer,
        }
    }

    #[tokio::test]
    async fn a_private_host_is_refused_with_the_way_that_works() {
        let off = Postgres::new(false);
        for host in ["10.0.0.5", "192.168.1.20", "[::1]"] {
            let error = off.address(&connection(host)).await.unwrap_err();
            assert_eq!(error.code, ErrorCode::Unreachable);
            let shown = host.trim_start_matches('[').trim_end_matches(']');
            assert_eq!(
                error.message,
                format!(
                    "{shown} is on a private network. This server doesn't allow sources on private networks: run the Otterflo runner on a machine that can reach the database, and connect it from there."
                )
            );
        }
        // A public address passes (the documentation networks aren't on the internet, so not
        // them), and with private sources on, any host does, as it was typed.
        assert_eq!(
            off.address(&connection("203.0.113.10"))
                .await
                .unwrap_err()
                .code,
            ErrorCode::Unreachable
        );
        assert_eq!(
            off.address(&connection("93.184.215.10")).await.unwrap(),
            "93.184.215.10"
        );
        assert_eq!(
            Postgres::new(true)
                .address(&connection("db.internal"))
                .await
                .unwrap(),
            "db.internal"
        );
    }

    #[test]
    fn values_keep_their_json_kind() {
        assert_eq!(json_value("INT8", "42"), json!(42));
        assert_eq!(json_value("FLOAT8", "1.5"), json!(1.5));
        assert_eq!(json_value("FLOAT8", "NaN"), json!("NaN"));
        assert_eq!(json_value("NUMERIC", "12.30"), json!("12.30"));
        assert_eq!(json_value("BOOL", "t"), json!(true));
        assert_eq!(json_value("JSONB", "{\"a\": 1}"), json!({ "a": 1 }));
        assert_eq!(
            json_value("TIMESTAMPTZ", "2026-11-23 10:00:00+00"),
            json!("2026-11-23 10:00:00+00")
        );
    }

    #[test]
    fn columns_without_a_rule_are_hidden_and_views_take_their_tables_rules() {
        let rules = vec![TableRules {
            schema: "public".into(),
            table: "contacts".into(),
            columns: BTreeMap::from([
                (
                    "id".to_string(),
                    ColumnRule {
                        access: Access::Visible,
                        mask: None,
                    },
                ),
                (
                    "email".to_string(),
                    ColumnRule {
                        access: Access::Masked,
                        mask: Some(Mask::Email),
                    },
                ),
                (
                    "phone".to_string(),
                    ColumnRule {
                        access: Access::Masked,
                        mask: None,
                    },
                ),
            ]),
        }];
        let live = |schema: &str| {
            ["id", "email", "phone", "ssn"]
                .iter()
                .map(|column| {
                    (
                        schema.to_string(),
                        "contacts".to_string(),
                        column.to_string(),
                    )
                })
                .collect::<Vec<_>>()
        };
        for (schema, rules_schema) in [("public", None), ("otterflo_support", Some("public"))] {
            let catalog = catalog_of(live(schema), &rules, rules_schema);
            let levels: Vec<Level> = catalog.tables[0].columns.iter().map(|c| c.level).collect();
            assert_eq!(
                levels,
                vec![
                    Level::Visible,
                    Level::Masked(Mask::Email),
                    Level::Masked(Mask::Full),
                    Level::Hidden
                ]
            );
        }
        // A view schema that isn't read through database roles gets no rules: all hidden.
        let catalog = catalog_of(live("otterflo_support"), &rules, None);
        assert!(
            catalog.tables[0]
                .columns
                .iter()
                .all(|c| c.level == Level::Hidden)
        );
    }

    #[test]
    fn knows_role_names_and_quotes_identifiers() {
        assert!(valid_role("otterflo_support") && valid_role("_x1"));
        assert!(
            !valid_role("Otterflo") && !valid_role("1x") && !valid_role("a-b") && !valid_role("")
        );
        assert_eq!(quote_ident("we\"ird"), "\"we\"\"ird\"");
    }
}
