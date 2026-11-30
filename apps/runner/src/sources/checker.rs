//! The read-only SQL check (contracts/data-sources.md, "Masking", (b)). Every query a source runs
//! passes it first. It parses the query with the PostgreSQL dialect and resolves every column the
//! query names against the live columns of the tables it reads, with the asker's levels:
//!
//! - one statement, a SELECT (or WITH … SELECT), and nothing that writes, locks or reaches past the
//!   source's tables;
//! - hidden columns appear nowhere: to the asker they don't exist;
//! - masked columns appear only as bare column references in the outermost select list (or passed
//!   through unchanged to it by subqueries, CTEs and UNION ALL), and their output is masked;
//! - functions come from an allowlist;
//! - anything it can't resolve without doubt is refused, with a message that says what to change.
//!
//! It is written to fail closed: every syntax it doesn't know is refused.

use super::mask::Mask;
use sqlparser::ast::{
    BinaryOperator, CastKind, Distinct, Expr, Function, FunctionArg, FunctionArgExpr,
    FunctionArgumentClause, FunctionArguments, GroupByExpr, Ident, InTarget, JoinConstraint,
    JoinOperator, LimitClause, NamedWindowExpr, ObjectName, ObjectNamePart, OrderBy, OrderByExpr,
    OrderByKind, OrderBySort, Query, Select, SelectFlavor, SelectItem, SetExpr, SetOperator,
    SetQuantifier, Statement, TableAlias, TableFactor, TableWithJoins, UnaryOperator, Value,
    WindowFrameBound, WindowSpec, WindowType,
};
use sqlparser::dialect::PostgreSqlDialect;
use sqlparser::parser::Parser;
use std::ops::ControlFlow;

/// The longest query text the check reads.
pub const MAX_SQL_CHARS: usize = 20_000;
/// How deep expressions and subqueries may nest.
const MAX_DEPTH: usize = 200;

/// What the asker may see of a column.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Level {
    Visible,
    Masked(Mask),
    Hidden,
}

#[derive(Clone, Debug)]
pub struct CatalogColumn {
    pub name: String,
    pub level: Level,
}

/// A table or view as the database has it now, with the asker's level for each column. Columns
/// without a rule are there too, hidden, so the check resolves names as Postgres does.
#[derive(Clone, Debug)]
pub struct CatalogTable {
    pub schema: String,
    pub name: String,
    pub columns: Vec<CatalogColumn>,
}

#[derive(Clone, Debug, Default)]
pub struct Catalog {
    pub tables: Vec<CatalogTable>,
}

#[derive(Clone, Debug)]
pub struct Options {
    /// The schemas unqualified table names resolve in, in order (the runner's search_path).
    pub schemas: Vec<String>,
    /// Whether tables may be named with their schema (not under database roles, where the
    /// audience's views are found through the search path alone).
    pub qualified_tables: bool,
}

/// Why a query can't run, in words for the person or agent who wrote it.
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
#[error("{0}")]
pub struct Rejected(pub String);

/// A query that passed the first checks: one SELECT statement.
#[derive(Debug)]
pub struct Parsed {
    query: Box<Query>,
}

/// A query that passed the check: for each output column, the mask its values get, if any.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Checked {
    pub masks: Vec<Option<Mask>>,
}

type Result<T> = std::result::Result<T, Rejected>;

fn reject<T>(message: impl Into<String>) -> Result<T> {
    Err(Rejected(message.into()))
}

/// A name as Postgres reads it: unquoted names fold to lower case (ASCII only), quoted ones don't.
fn ident(ident: &Ident) -> String {
    if ident.quote_style.is_some() {
        ident.value.clone()
    } else {
        ident.value.to_ascii_lowercase()
    }
}

fn shown(parts: &[Ident]) -> String {
    parts
        .iter()
        .map(|part| part.value.as_str())
        .collect::<Vec<_>>()
        .join(".")
}

fn name_parts(name: &ObjectName) -> Option<Vec<&Ident>> {
    name.0
        .iter()
        .map(|part| match part {
            ObjectNamePart::Identifier(ident) => Some(ident),
            _ => None,
        })
        .collect()
}

fn name_the_columns() -> Rejected {
    Rejected(
        "Name the columns you want, such as SELECT id, name FROM accounts: * and whole rows aren't allowed, so masked and hidden columns can't slip through."
            .into(),
    )
}

fn masked_use(name: &str) -> Rejected {
    Rejected(format!(
        "{name} is masked for you, so you can only select it as it is, in the outer SELECT list. It can't be filtered, joined, grouped, sorted, compared, counted, cast or passed to a function."
    ))
}

fn unknown_column(name: &str) -> Rejected {
    Rejected(format!("Unknown column {name}."))
}

fn unsupported(what: &str) -> Rejected {
    Rejected(format!(
        "{what} isn't supported by this source's read-only check. Rewrite the query without it."
    ))
}

/// Parses a query: exactly one statement, and a SELECT.
pub fn parse(sql: &str) -> Result<Parsed> {
    if sql.chars().count() > MAX_SQL_CHARS {
        return reject(format!(
            "The query is longer than {MAX_SQL_CHARS} characters."
        ));
    }
    if sql.trim().trim_matches(';').trim().is_empty() {
        return reject("Write a query, such as SELECT id, name FROM accounts LIMIT 10.");
    }
    let mut statements = Parser::parse_sql(&PostgreSqlDialect {}, sql)
        .map_err(|error| Rejected(format!("The query can't be read: {error}.")))?;
    if statements.len() != 1 {
        return reject("Send one statement at a time.");
    }
    match statements.pop() {
        Some(Statement::Query(query)) => Ok(Parsed { query }),
        _ => reject("Only SELECT queries can run: this source is read-only."),
    }
}

impl Parsed {
    /// The tables the query names, anywhere in it: `(schema, table)` as Postgres reads them.
    /// The runner looks up their live columns before the check.
    pub fn relations(&self) -> Vec<(Option<String>, String)> {
        let mut found = Vec::new();
        let _ = sqlparser::ast::visit_relations(&*self.query, |name| {
            if let Some(parts) = name_parts(name) {
                let entry = match parts.as_slice() {
                    [table] => Some((None, ident(table))),
                    [schema, table] => Some((Some(ident(schema)), ident(table))),
                    _ => None,
                };
                if let Some(entry) = entry
                    && !found.contains(&entry)
                {
                    found.push(entry);
                }
            }
            ControlFlow::<()>::Continue(())
        });
        found
    }
}

/// Checks a parsed query against the catalog.
pub fn check(parsed: &Parsed, catalog: &Catalog, options: &Options) -> Result<Checked> {
    let mut checker = Checker {
        catalog,
        options,
        depth: 0,
    };
    let outputs = checker.query(&parsed.query, None, None)?;
    Ok(Checked {
        masks: outputs
            .iter()
            .map(|output| match output.level {
                Level::Masked(mask) => Some(mask),
                _ => None,
            })
            .collect(),
    })
}

/// A column a FROM item gives the query: of a table (with the asker's level), or a subquery's
/// output (visible, or masked when it passes a masked column through unchanged).
#[derive(Clone, Debug)]
struct Col {
    name: String,
    level: Level,
}

#[derive(Clone, Debug)]
struct Rel {
    /// What the query qualifies its columns with: its alias, or the table's name. None: a
    /// subquery without an alias.
    alias: Option<String>,
    columns: Vec<Col>,
}

/// The FROM items of one SELECT, and the columns its USING joins merged.
#[derive(Clone, Debug, Default)]
struct Scope {
    rels: Vec<Rel>,
    merged: Vec<(String, Level)>,
}

/// Scopes from the innermost out, for correlated subqueries.
struct Env<'a> {
    scope: &'a Scope,
    parent: Option<&'a Env<'a>>,
}

/// One output column of a query.
#[derive(Clone, Debug)]
struct Out {
    name: Option<String>,
    level: Level,
}

/// The WITH queries in reach, the innermost first.
struct Ctes<'a> {
    defs: Vec<(String, Vec<Out>)>,
    parent: Option<&'a Ctes<'a>>,
}

enum Lookup {
    Found(Level),
    Missing,
    Ambiguous,
}

struct Checker<'c> {
    catalog: &'c Catalog,
    options: &'c Options,
    depth: usize,
}

const ALLOWED_FUNCTIONS: &[&str] = &[
    // Aggregates.
    "count",
    "sum",
    "avg",
    "min",
    "max",
    "bool_and",
    "bool_or",
    "every",
    "string_agg",
    "array_agg",
    "stddev",
    "stddev_pop",
    "stddev_samp",
    "variance",
    "var_pop",
    "var_samp",
    "percentile_cont",
    "percentile_disc",
    "mode",
    "corr",
    "covar_pop",
    "covar_samp",
    // Window functions.
    "row_number",
    "rank",
    "dense_rank",
    "percent_rank",
    "cume_dist",
    "ntile",
    "lag",
    "lead",
    "first_value",
    "last_value",
    "nth_value",
    // Strings.
    "lower",
    "upper",
    "initcap",
    "length",
    "char_length",
    "character_length",
    "octet_length",
    "substr",
    "substring",
    "left",
    "right",
    "ltrim",
    "rtrim",
    "btrim",
    "lpad",
    "rpad",
    "concat",
    "concat_ws",
    "replace",
    "split_part",
    "strpos",
    "reverse",
    "repeat",
    "starts_with",
    "translate",
    "regexp_replace",
    "regexp_match",
    "regexp_like",
    "to_char",
    "to_number",
    "to_date",
    "to_timestamp",
    // Numbers.
    "abs",
    "ceil",
    "ceiling",
    "floor",
    "round",
    "trunc",
    "mod",
    "div",
    "power",
    "sqrt",
    "cbrt",
    "exp",
    "ln",
    "log",
    "log10",
    "sign",
    "pi",
    "width_bucket",
    // Comparisons and nulls.
    "coalesce",
    "nullif",
    "greatest",
    "least",
    "num_nulls",
    "num_nonnulls",
    // Dates and times.
    "now",
    "current_date",
    "current_timestamp",
    "current_time",
    "localtime",
    "localtimestamp",
    "clock_timestamp",
    "statement_timestamp",
    "transaction_timestamp",
    "date_trunc",
    "date_part",
    "date_bin",
    "age",
    "make_date",
    "make_time",
    "make_timestamp",
    "make_timestamptz",
    "make_interval",
    "justify_days",
    "justify_hours",
    "justify_interval",
    "isfinite",
    // JSON.
    "json_array_length",
    "jsonb_array_length",
    "json_extract_path_text",
    "jsonb_extract_path_text",
    "json_extract_path",
    "jsonb_extract_path",
    "json_typeof",
    "jsonb_typeof",
    "json_build_object",
    "jsonb_build_object",
    "json_build_array",
    "jsonb_build_array",
    // Arrays.
    "array_length",
    "cardinality",
    "array_position",
    "array_to_string",
    // Text search.
    "to_tsvector",
    "to_tsquery",
    "plainto_tsquery",
    "websearch_to_tsquery",
    "ts_rank",
];

/// Functions refused with a reason: they read files, settings or other databases, wait, write,
/// or reach other sessions. Everything else off the allowlist is refused too.
const DENIED_PREFIXES: &[&str] = &[
    "pg_",
    "dblink",
    "lo_",
    "query_to_xml",
    "table_to_xml",
    "schema_to_xml",
    "database_to_xml",
    "cursor_to_xml",
    "xpath",
    "set_config",
    "current_setting",
    "nextval",
    "setval",
    "currval",
    "lastval",
    "txid_",
    "to_json",
    "to_jsonb",
    "row_to_json",
    "json_agg",
    "jsonb_agg",
    "json_object_agg",
    "jsonb_object_agg",
    "array_to_json",
];

impl<'c> Checker<'c> {
    fn enter(&mut self) -> Result<()> {
        self.depth += 1;
        if self.depth > MAX_DEPTH {
            return reject("The query is nested too deeply.");
        }
        Ok(())
    }

    fn leave(&mut self) {
        self.depth -= 1;
    }

    // --- queries -----------------------------------------------------------------------------

    fn query(&mut self, q: &Query, env: Option<&Env>, ctes: Option<&Ctes>) -> Result<Vec<Out>> {
        self.enter()?;
        if !q.locks.is_empty() {
            return reject(
                "Locking clauses (FOR UPDATE, FOR SHARE) aren't allowed: this source is read-only.",
            );
        }
        if q.for_clause.is_some()
            || q.settings.is_some()
            || q.format_clause.is_some()
            || !q.pipe_operators.is_empty()
        {
            return Err(unsupported("This clause"));
        }
        let local;
        let ctes = match &q.with {
            None => ctes,
            Some(with) => {
                if with.recursive {
                    return reject("WITH RECURSIVE isn't supported yet.");
                }
                let mut defs = Ctes {
                    defs: Vec::new(),
                    parent: ctes,
                };
                for cte in &with.cte_tables {
                    if cte.from.is_some() {
                        return Err(unsupported("WITH … FROM"));
                    }
                    let outputs = self.query(&cte.query, env, Some(&defs))?;
                    let outputs = rename(outputs, &cte.alias)?;
                    let name = ident(&cte.alias.name);
                    if defs.defs.iter().any(|(known, _)| *known == name) {
                        return reject(format!("The WITH query {name} is named more than once."));
                    }
                    defs.defs.push((name, outputs));
                }
                local = defs;
                Some(&local)
            }
        };
        let outputs = match &*q.body {
            SetExpr::Select(select) => self.select(select, env, ctes, q.order_by.as_ref())?,
            body => {
                let outputs = self.set_expr(body, env, ctes)?;
                if let Some(order_by) = &q.order_by {
                    self.order_by(order_by, &outputs, None, ctes)?;
                }
                outputs
            }
        };
        match &q.limit_clause {
            None => {}
            Some(LimitClause::LimitOffset {
                limit,
                offset,
                limit_by,
            }) => {
                if !limit_by.is_empty() {
                    return Err(unsupported("LIMIT BY"));
                }
                if let Some(limit) = limit {
                    self.expr(limit, None, ctes)?;
                }
                if let Some(offset) = offset {
                    self.expr(&offset.value, None, ctes)?;
                }
            }
            Some(LimitClause::OffsetCommaLimit { .. }) => {
                return reject("Write LIMIT n OFFSET m.");
            }
        }
        if let Some(fetch) = &q.fetch
            && let Some(quantity) = &fetch.quantity
        {
            self.expr(quantity, None, ctes)?;
        }
        self.leave();
        Ok(outputs)
    }

    fn set_expr(
        &mut self,
        body: &SetExpr,
        env: Option<&Env>,
        ctes: Option<&Ctes>,
    ) -> Result<Vec<Out>> {
        match body {
            SetExpr::Select(select) => self.select(select, env, ctes, None),
            SetExpr::Query(query) => self.query(query, env, ctes),
            SetExpr::SetOperation {
                op,
                set_quantifier,
                left,
                right,
            } => {
                if matches!(op, SetOperator::Minus) {
                    return reject("Write EXCEPT instead of MINUS.");
                }
                let all = match set_quantifier {
                    SetQuantifier::All => true,
                    SetQuantifier::Distinct | SetQuantifier::None => false,
                    _ => return Err(unsupported("UNION BY NAME")),
                };
                let left = self.set_expr(left, env, ctes)?;
                let right = self.set_expr(right, env, ctes)?;
                if left.len() != right.len() {
                    return reject(
                        "Each side of a UNION, INTERSECT or EXCEPT must have the same number of columns.",
                    );
                }
                let union_all = all && matches!(op, SetOperator::Union);
                let mut outputs = Vec::with_capacity(left.len());
                for (l, r) in left.into_iter().zip(right) {
                    let level = match (l.level, r.level) {
                        (Level::Masked(a), Level::Masked(b)) => Level::Masked(a.merge(b)),
                        (Level::Masked(a), _) | (_, Level::Masked(a)) => Level::Masked(a),
                        _ => Level::Visible,
                    };
                    let name = l.name.or(r.name);
                    if !union_all && level != Level::Visible {
                        return reject(format!(
                            "UNION, INTERSECT and EXCEPT compare rows, so they can't include {}, which is masked for you. Use UNION ALL.",
                            name.as_deref().unwrap_or("a masked column")
                        ));
                    }
                    outputs.push(Out { name, level });
                }
                Ok(outputs)
            }
            SetExpr::Values(_) => {
                reject("VALUES lists aren't supported here: select from a table.")
            }
            SetExpr::Table(_) => Err(name_the_columns()),
            SetExpr::Insert(_) | SetExpr::Update(_) | SetExpr::Delete(_) | SetExpr::Merge(_) => {
                reject("Only reads are allowed: this source is read-only.")
            }
        }
    }

    fn select(
        &mut self,
        s: &Select,
        env: Option<&Env>,
        ctes: Option<&Ctes>,
        order_by: Option<&OrderBy>,
    ) -> Result<Vec<Out>> {
        if s.into.is_some() {
            return reject("SELECT … INTO creates a table: this source is read-only.");
        }
        // `s.optimizer_hints` (`SELECT /*+ … */`) are comments to Postgres: the query text goes to
        // the server as written, comments and all, so they pass as any comment does.
        if s.top.is_some()
            || s.select_modifiers.is_some()
            || s.exclude.is_some()
            || !s.lateral_views.is_empty()
            || s.prewhere.is_some()
            || !s.cluster_by.is_empty()
            || !s.distribute_by.is_empty()
            || !s.sort_by.is_empty()
            || s.qualify.is_some()
            || s.value_table_mode.is_some()
            || !s.connect_by.is_empty()
            || !matches!(s.flavor, SelectFlavor::Standard)
        {
            return Err(unsupported("This SELECT syntax"));
        }
        let scope = self.from(&s.from, env, ctes)?;
        let inner = Env {
            scope: &scope,
            parent: env,
        };
        if let Some(selection) = &s.selection {
            self.expr(selection, Some(&inner), ctes)?;
        }
        let mut outputs = Vec::with_capacity(s.projection.len());
        for item in &s.projection {
            let (expr, alias) = match item {
                SelectItem::UnnamedExpr(expr) => (expr, None),
                SelectItem::ExprWithAlias { expr, alias } => (expr, Some(ident(alias))),
                SelectItem::ExprWithAliases { .. } => {
                    return Err(unsupported("More than one alias for a column"));
                }
                SelectItem::Wildcard(_) | SelectItem::QualifiedWildcard(..) => {
                    return Err(name_the_columns());
                }
            };
            let level = match bare(expr) {
                Some(parts) => self.column(parts, Some(&inner))?,
                None => {
                    self.expr(expr, Some(&inner), ctes)?;
                    Level::Visible
                }
            };
            outputs.push(Out {
                name: alias.or_else(|| output_name(expr)),
                level,
            });
        }
        let masked = outputs.iter().find(|output| output.level != Level::Visible);
        match &s.distinct {
            // SELECT ALL is a plain SELECT: it keeps every row.
            None | Some(Distinct::All) => {}
            Some(distinct) => {
                if let Distinct::On(exprs) = distinct {
                    for expr in exprs {
                        self.expr(expr, Some(&inner), ctes)?;
                    }
                }
                if let Some(output) = masked {
                    return reject(format!(
                        "DISTINCT compares rows, so it can't include {}, which is masked for you.",
                        output.name.as_deref().unwrap_or("a masked column")
                    ));
                }
            }
        }
        match &s.group_by {
            GroupByExpr::All(_) => return reject("Name the GROUP BY columns."),
            GroupByExpr::Expressions(exprs, modifiers) => {
                if !modifiers.is_empty() {
                    return Err(unsupported("GROUP BY … WITH"));
                }
                for expr in exprs {
                    self.group_item(expr, &outputs, &inner, ctes)?;
                }
            }
        }
        if let Some(having) = &s.having {
            self.expr(having, Some(&inner), ctes)?;
        }
        for window in &s.named_window {
            if let NamedWindowExpr::WindowSpec(spec) = &window.1 {
                self.window(spec, Some(&inner), ctes)?;
            }
        }
        if let Some(order_by) = order_by {
            self.order_by(order_by, &outputs, Some(&inner), ctes)?;
        }
        Ok(outputs)
    }

    /// GROUP BY: a name is an input column first (as Postgres reads it), then an output column;
    /// a number is an output column.
    fn group_item(
        &mut self,
        expr: &Expr,
        outputs: &[Out],
        env: &Env,
        ctes: Option<&Ctes>,
    ) -> Result<()> {
        if let Some(position) = position(expr) {
            return output_at(outputs, position).and_then(visible_output);
        }
        if let Expr::Identifier(id) = expr {
            let name = ident(id);
            match self.lookup(&name, Some(env)) {
                Lookup::Found(level) => return visible(level, &id.value),
                Lookup::Ambiguous => return Err(ambiguous(&id.value)),
                Lookup::Missing => {
                    let named: Vec<&Out> = outputs
                        .iter()
                        .filter(|output| output.name.as_deref() == Some(name.as_str()))
                        .collect();
                    return match named.as_slice() {
                        [output] => visible_output(output),
                        [] => Err(self.missing(&name, &id.value, Some(env))),
                        _ => Err(ambiguous(&id.value)),
                    };
                }
            }
        }
        self.expr(expr, Some(env), ctes)
    }

    /// ORDER BY: a name is an output column first (as Postgres reads it), then an input column;
    /// a number is an output column. After a UNION (`env` None) only output columns can be named.
    fn order_by(
        &mut self,
        order_by: &OrderBy,
        outputs: &[Out],
        env: Option<&Env>,
        ctes: Option<&Ctes>,
    ) -> Result<()> {
        if order_by.interpolate.is_some() {
            return Err(unsupported("ORDER BY … INTERPOLATE"));
        }
        let items = match &order_by.kind {
            OrderByKind::Expressions(items) => items,
            OrderByKind::All(_) => return reject("Name the ORDER BY columns."),
        };
        for item in items {
            if item.with_fill.is_some() {
                return Err(unsupported("ORDER BY … WITH FILL"));
            }
            sort_order(item)?;
            if let Some(position) = position(&item.expr) {
                output_at(outputs, position).and_then(visible_output)?;
                continue;
            }
            if let Expr::Identifier(id) = &item.expr {
                let name = ident(id);
                let named: Vec<&Out> = outputs
                    .iter()
                    .filter(|output| output.name.as_deref() == Some(name.as_str()))
                    .collect();
                match named.as_slice() {
                    [output] => {
                        visible_output(output)?;
                        continue;
                    }
                    [] => {}
                    _ => return Err(ambiguous(&id.value)),
                }
            }
            if env.is_none() {
                return reject(
                    "ORDER BY after UNION, INTERSECT or EXCEPT can only name output columns, or their numbers.",
                );
            }
            self.expr(&item.expr, env, ctes)?;
        }
        Ok(())
    }

    // --- FROM --------------------------------------------------------------------------------

    fn from(
        &mut self,
        from: &[TableWithJoins],
        env: Option<&Env>,
        ctes: Option<&Ctes>,
    ) -> Result<Scope> {
        let mut scope = Scope::default();
        for item in from {
            self.join_tree(item, &mut scope, env, ctes)?;
        }
        Ok(scope)
    }

    fn join_tree(
        &mut self,
        item: &TableWithJoins,
        scope: &mut Scope,
        env: Option<&Env>,
        ctes: Option<&Ctes>,
    ) -> Result<()> {
        self.factor(&item.relation, scope, env, ctes)?;
        for join in &item.joins {
            if join.global {
                return Err(unsupported("GLOBAL JOIN"));
            }
            let constraint = match &join.join_operator {
                JoinOperator::Join(c)
                | JoinOperator::Inner(c)
                | JoinOperator::Left(c)
                | JoinOperator::LeftOuter(c)
                | JoinOperator::Right(c)
                | JoinOperator::RightOuter(c)
                | JoinOperator::FullOuter(c)
                | JoinOperator::CrossJoin(c) => c,
                _ => return Err(unsupported("This kind of join")),
            };
            let before = scope.rels.len();
            self.factor(&join.relation, scope, env, ctes)?;
            match constraint {
                JoinConstraint::None => {}
                JoinConstraint::On(expr) => {
                    let snapshot = scope.clone();
                    let inner = Env {
                        scope: &snapshot,
                        parent: env,
                    };
                    self.expr(expr, Some(&inner), ctes)?;
                }
                JoinConstraint::Using(names) => {
                    for name in names {
                        let parts = name_parts(name).unwrap_or_default();
                        let [part] = parts.as_slice() else {
                            return reject("USING takes column names.");
                        };
                        let column = ident(part);
                        let side = |rels: &[Rel]| -> Result<Level> {
                            let found: Vec<&Col> = rels
                                .iter()
                                .flat_map(|rel| rel.columns.iter().filter(|c| c.name == column))
                                .collect();
                            match found.as_slice() {
                                [col] if col.level != Level::Hidden => Ok(col.level),
                                [_] | [] => Err(unknown_column(&part.value)),
                                _ => Err(ambiguous(&part.value)),
                            }
                        };
                        visible(side(&scope.rels[..before])?, &part.value)?;
                        visible(side(&scope.rels[before..])?, &part.value)?;
                        scope.merged.push((column, Level::Visible));
                    }
                }
                JoinConstraint::UsingAlias(..) => {
                    return Err(unsupported("An alias on USING (…)"));
                }
                JoinConstraint::Natural => {
                    return reject(
                        "NATURAL JOIN matches columns by their names, so name them: JOIN … ON … or USING (…).",
                    );
                }
            }
        }
        Ok(())
    }

    fn factor(
        &mut self,
        factor: &TableFactor,
        scope: &mut Scope,
        env: Option<&Env>,
        ctes: Option<&Ctes>,
    ) -> Result<()> {
        let rel = match factor {
            TableFactor::Table {
                name,
                alias,
                args,
                with_hints,
                version,
                with_ordinality,
                partitions,
                json_path,
                sample,
                index_directives,
                inheritance,
            } => {
                if args.is_some() {
                    return reject(
                        "Functions can't be used as tables in FROM: select from tables, views and subqueries.",
                    );
                }
                // `inheritance`: ONLY t, or t *.
                if !with_hints.is_empty()
                    || version.is_some()
                    || *with_ordinality
                    || !partitions.is_empty()
                    || json_path.is_some()
                    || sample.is_some()
                    || !index_directives.is_empty()
                    || inheritance.is_some()
                {
                    return Err(unsupported("This table option"));
                }
                self.table(name, alias.as_ref(), ctes)?
            }
            TableFactor::Derived {
                lateral,
                subquery,
                alias,
                sample,
            } => {
                if sample.is_some() {
                    return Err(unsupported("This table option"));
                }
                let outputs = if *lateral {
                    let snapshot = scope.clone();
                    let inner = Env {
                        scope: &snapshot,
                        parent: env,
                    };
                    self.query(subquery, Some(&inner), ctes)?
                } else {
                    self.query(subquery, env, ctes)?
                };
                let rel = Rel {
                    alias: None,
                    columns: outputs
                        .into_iter()
                        .map(|output| Col {
                            name: output.name.unwrap_or_else(|| "?column?".into()),
                            level: output.level,
                        })
                        .collect(),
                };
                match alias {
                    Some(alias) => aliased(rel, alias)?,
                    None => rel,
                }
            }
            TableFactor::NestedJoin {
                table_with_joins,
                alias,
            } => {
                if alias.is_some() {
                    return Err(unsupported("An alias on a parenthesized join"));
                }
                let mut nested = Scope::default();
                self.join_tree(table_with_joins, &mut nested, env, ctes)?;
                for rel in nested.rels {
                    push_rel(scope, rel)?;
                }
                scope.merged.extend(nested.merged);
                return Ok(());
            }
            _ => {
                return reject(
                    "This kind of FROM item isn't supported: select from tables, views and subqueries.",
                );
            }
        };
        push_rel(scope, rel)
    }

    /// A table the query names: one of its WITH queries, or a table of the source.
    fn table(
        &self,
        name: &ObjectName,
        alias: Option<&TableAlias>,
        ctes: Option<&Ctes>,
    ) -> Result<Rel> {
        let Some(parts) = name_parts(name) else {
            return Err(unsupported("This table name"));
        };
        let written = parts
            .iter()
            .map(|part| part.value.as_str())
            .collect::<Vec<_>>()
            .join(".");
        let unknown = || Rejected(format!("Unknown table {written}."));
        let rel = match parts.as_slice() {
            [table] => {
                let table = ident(table);
                let mut cte = ctes;
                let mut found = None;
                while let Some(level) = cte {
                    if let Some((_, outputs)) = level.defs.iter().find(|(n, _)| *n == table) {
                        found = Some(Rel {
                            alias: Some(table.clone()),
                            columns: outputs
                                .iter()
                                .map(|output| Col {
                                    name: output.name.clone().unwrap_or_else(|| "?column?".into()),
                                    level: output.level,
                                })
                                .collect(),
                        });
                        break;
                    }
                    cte = level.parent;
                }
                match found {
                    Some(rel) => rel,
                    None => {
                        let table_found = self
                            .options
                            .schemas
                            .iter()
                            .find_map(|schema| self.catalog_table(schema, &table))
                            .ok_or_else(unknown)?;
                        table_rel(table_found, &table).ok_or_else(unknown)?
                    }
                }
            }
            [schema, table] => {
                if !self.options.qualified_tables {
                    return reject(format!(
                        "Leave out the schema: write {}, not {written}.",
                        table.value
                    ));
                }
                let (schema, table) = (ident(schema), ident(table));
                if !self.options.schemas.contains(&schema) {
                    return Err(unknown());
                }
                let found = self.catalog_table(&schema, &table).ok_or_else(unknown)?;
                table_rel(found, &table).ok_or_else(unknown)?
            }
            _ => return Err(unknown()),
        };
        match alias {
            Some(alias) => aliased(rel, alias),
            None => Ok(rel),
        }
    }

    fn catalog_table(&self, schema: &str, table: &str) -> Option<&'c CatalogTable> {
        self.catalog
            .tables
            .iter()
            .find(|t| t.schema == schema && t.name == table)
    }

    // --- columns -----------------------------------------------------------------------------

    fn lookup(&self, name: &str, env: Option<&Env>) -> Lookup {
        let mut current = env;
        while let Some(e) = current {
            if let Some((_, level)) = e.scope.merged.iter().find(|(merged, _)| merged == name) {
                return Lookup::Found(*level);
            }
            let found: Vec<&Col> = e
                .scope
                .rels
                .iter()
                .flat_map(|rel| rel.columns.iter().filter(|col| col.name == name))
                .collect();
            match found.as_slice() {
                [] => current = e.parent,
                [col] => return Lookup::Found(col.level),
                _ => return Lookup::Ambiguous,
            }
        }
        Lookup::Missing
    }

    /// Why a name that is no column can't be read: a whole row, or nothing at all.
    fn missing(&self, name: &str, written: &str, env: Option<&Env>) -> Rejected {
        let mut current = env;
        while let Some(e) = current {
            if e.scope
                .rels
                .iter()
                .any(|rel| rel.alias.as_deref() == Some(name))
            {
                return name_the_columns();
            }
            current = e.parent;
        }
        unknown_column(written)
    }

    /// A column reference, resolved as Postgres resolves it. Hidden columns don't exist.
    fn column(&self, parts: &[Ident], env: Option<&Env>) -> Result<Level> {
        match parts {
            [column] => {
                let name = ident(column);
                match self.lookup(&name, env) {
                    Lookup::Found(Level::Hidden) => Err(unknown_column(&column.value)),
                    Lookup::Found(level) => Ok(level),
                    Lookup::Ambiguous => Err(ambiguous(&column.value)),
                    Lookup::Missing => Err(self.missing(&name, &column.value, env)),
                }
            }
            [table, column] => {
                let (table_name, name) = (ident(table), ident(column));
                let mut current = env;
                while let Some(e) = current {
                    let rels: Vec<&Rel> = e
                        .scope
                        .rels
                        .iter()
                        .filter(|rel| rel.alias.as_deref() == Some(table_name.as_str()))
                        .collect();
                    match rels.as_slice() {
                        [] => current = e.parent,
                        [rel] => {
                            let found: Vec<&Col> =
                                rel.columns.iter().filter(|col| col.name == name).collect();
                            return match found.as_slice() {
                                [col] if col.level != Level::Hidden => Ok(col.level),
                                [_] | [] => Err(Rejected(format!(
                                    "{} has no column {}.",
                                    table.value, column.value
                                ))),
                                _ => Err(ambiguous(&shown(parts))),
                            };
                        }
                        _ => return Err(ambiguous(&table.value)),
                    }
                }
                Err(Rejected(format!(
                    "Unknown table or alias {} in {}.",
                    table.value,
                    shown(parts)
                )))
            }
            _ => reject(format!(
                "Write {} as table.column, or as the column alone.",
                shown(parts)
            )),
        }
    }

    // --- expressions -------------------------------------------------------------------------

    /// An expression the query computes with. Every column in it must be visible: a masked
    /// column is allowed only bare in the outer select list (`select`).
    fn expr(&mut self, e: &Expr, env: Option<&Env>, ctes: Option<&Ctes>) -> Result<()> {
        self.enter()?;
        match e {
            Expr::Identifier(id) => {
                let level = self.column(std::slice::from_ref(id), env)?;
                visible(level, &id.value)?;
            }
            Expr::CompoundIdentifier(parts) => {
                let level = self.column(parts, env)?;
                visible(level, &shown(parts))?;
            }
            Expr::CompoundFieldAccess { root, access_chain } => {
                self.expr(root, env, ctes)?;
                for access in access_chain {
                    match access {
                        sqlparser::ast::AccessExpr::Subscript(subscript) => match subscript {
                            sqlparser::ast::Subscript::Index { index } => {
                                self.expr(index, env, ctes)?
                            }
                            sqlparser::ast::Subscript::Slice {
                                lower_bound,
                                upper_bound,
                                stride,
                            } => {
                                for bound in
                                    [lower_bound, upper_bound, stride].into_iter().flatten()
                                {
                                    self.expr(bound, env, ctes)?;
                                }
                            }
                        },
                        sqlparser::ast::AccessExpr::Dot(_) => {
                            return Err(unsupported("Reading a field of a composite value"));
                        }
                    }
                }
            }
            Expr::IsFalse(inner)
            | Expr::IsNotFalse(inner)
            | Expr::IsTrue(inner)
            | Expr::IsNotTrue(inner)
            | Expr::IsNull(inner)
            | Expr::IsNotNull(inner)
            | Expr::IsUnknown(inner)
            | Expr::IsNotUnknown(inner)
            | Expr::Nested(inner) => self.expr(inner, env, ctes)?,
            Expr::IsNormalized { expr, .. } => self.expr(expr, env, ctes)?,
            Expr::IsDistinctFrom(a, b) | Expr::IsNotDistinctFrom(a, b) => {
                self.expr(a, env, ctes)?;
                self.expr(b, env, ctes)?;
            }
            Expr::In {
                expr,
                target,
                global,
                ..
            } => {
                if *global {
                    return Err(unsupported("GLOBAL IN"));
                }
                self.expr(expr, env, ctes)?;
                match target {
                    InTarget::List(list) => {
                        for item in list {
                            self.expr(item, env, ctes)?;
                        }
                    }
                    InTarget::Subquery(subquery) => self.subquery(subquery, env, ctes)?,
                    InTarget::Unnest(_) | InTarget::Table { .. } => {
                        return Err(unsupported("This expression"));
                    }
                }
            }
            Expr::Between {
                expr, low, high, ..
            } => {
                self.expr(expr, env, ctes)?;
                self.expr(low, env, ctes)?;
                self.expr(high, env, ctes)?;
            }
            Expr::BinaryOp { left, op, right } => {
                if !binary_allowed(op) {
                    return reject(format!("The operator {op} isn't supported here."));
                }
                self.expr(left, env, ctes)?;
                self.expr(right, env, ctes)?;
            }
            Expr::Like {
                expr,
                pattern,
                escape_char,
                ..
            }
            | Expr::ILike {
                expr,
                pattern,
                escape_char,
                ..
            }
            | Expr::SimilarTo {
                expr,
                pattern,
                escape_char,
                ..
            } => {
                self.expr(expr, env, ctes)?;
                self.expr(pattern, env, ctes)?;
                // The parser takes any expression after ESCAPE, columns and subqueries included.
                // A literal is all the check allows there.
                if let Some(escape) = escape_char {
                    if !matches!(**escape, Expr::Value(_)) {
                        return Err(unsupported("ESCAPE with anything but a literal"));
                    }
                    self.expr(escape, env, ctes)?;
                }
            }
            Expr::AnyOp {
                left,
                compare_op,
                right,
                ..
            }
            | Expr::AllOp {
                left,
                compare_op,
                right,
            } => {
                if !binary_allowed(compare_op) {
                    return reject(format!("The operator {compare_op} isn't supported here."));
                }
                self.expr(left, env, ctes)?;
                self.expr(right, env, ctes)?;
            }
            Expr::UnaryOp { op, expr } => {
                if !matches!(
                    op,
                    UnaryOperator::Plus
                        | UnaryOperator::Minus
                        | UnaryOperator::Not
                        | UnaryOperator::BitwiseNot
                        | UnaryOperator::PGSquareRoot
                        | UnaryOperator::PGCubeRoot
                        | UnaryOperator::PGAbs
                ) {
                    return reject(format!("The operator {op} isn't supported here."));
                }
                self.expr(expr, env, ctes)?;
            }
            Expr::Cast {
                kind,
                expr,
                data_type,
                format,
            } => {
                if !matches!(kind, CastKind::Cast | CastKind::DoubleColon) || format.is_some() {
                    return Err(unsupported("This kind of cast"));
                }
                refuse_reg_type(&data_type.to_string())?;
                self.expr(expr, env, ctes)?;
            }
            Expr::AtTimeZone {
                timestamp,
                time_zone,
            } => {
                self.expr(timestamp, env, ctes)?;
                self.expr(time_zone, env, ctes)?;
            }
            Expr::Extract { expr, .. }
            | Expr::Ceil { expr, .. }
            | Expr::Floor { expr, .. }
            | Expr::Collate { expr, .. } => self.expr(expr, env, ctes)?,
            Expr::Position { expr, r#in } => {
                self.expr(expr, env, ctes)?;
                self.expr(r#in, env, ctes)?;
            }
            Expr::Substring {
                expr,
                substring_from,
                substring_for,
                ..
            } => {
                self.expr(expr, env, ctes)?;
                for part in [substring_from, substring_for].into_iter().flatten() {
                    self.expr(part, env, ctes)?;
                }
            }
            Expr::Trim {
                expr,
                trim_what,
                trim_characters,
                ..
            } => {
                self.expr(expr, env, ctes)?;
                if let Some(what) = trim_what {
                    self.expr(what, env, ctes)?;
                }
                for character in trim_characters.iter().flatten() {
                    self.expr(character, env, ctes)?;
                }
            }
            Expr::Overlay {
                expr,
                overlay_what,
                overlay_from,
                overlay_for,
            } => {
                self.expr(expr, env, ctes)?;
                self.expr(overlay_what, env, ctes)?;
                self.expr(overlay_from, env, ctes)?;
                if let Some(count) = overlay_for {
                    self.expr(count, env, ctes)?;
                }
            }
            Expr::Value(value) => {
                if let Value::Placeholder(_) = value.value {
                    return reject(
                        "Parameters ($1) aren't supported: write the values in the query.",
                    );
                }
            }
            Expr::TypedString(typed) => refuse_reg_type(&typed.data_type.to_string())?,
            Expr::Function(function) => self.function(function, env, ctes)?,
            Expr::Case {
                operand,
                conditions,
                else_result,
                ..
            } => {
                if let Some(operand) = operand {
                    self.expr(operand, env, ctes)?;
                }
                for when in conditions {
                    self.expr(&when.condition, env, ctes)?;
                    self.expr(&when.result, env, ctes)?;
                }
                if let Some(otherwise) = else_result {
                    self.expr(otherwise, env, ctes)?;
                }
            }
            Expr::Exists { subquery, .. } | Expr::Subquery(subquery) => {
                self.subquery(subquery, env, ctes)?
            }
            Expr::GroupingSets(sets) | Expr::Cube(sets) | Expr::Rollup(sets) => {
                for set in sets {
                    for item in set {
                        self.expr(item, env, ctes)?;
                    }
                }
            }
            Expr::Tuple(items) => {
                for item in items {
                    self.expr(item, env, ctes)?;
                }
            }
            Expr::Array(array) => {
                for item in &array.elem {
                    self.expr(item, env, ctes)?;
                }
            }
            Expr::Interval(interval) => self.expr(&interval.value, env, ctes)?,
            Expr::Wildcard(_) | Expr::QualifiedWildcard(..) => return Err(name_the_columns()),
            _ => return Err(unsupported("This expression")),
        }
        self.leave();
        Ok(())
    }

    /// A subquery read by an expression (`IN`, `EXISTS`, a comparison, a scalar subquery). Its
    /// output is compared or computed with, so none of it may be masked.
    fn subquery(&mut self, query: &Query, env: Option<&Env>, ctes: Option<&Ctes>) -> Result<()> {
        let outputs = self.query(query, env, ctes)?;
        if let Some(output) = outputs.iter().find(|output| output.level != Level::Visible) {
            return reject(format!(
                "{} is masked for you, so a subquery can't hand it to the rest of the query. Select it in the outer SELECT list instead.",
                output.name.as_deref().unwrap_or("A masked column")
            ));
        }
        Ok(())
    }

    fn function(&mut self, f: &Function, env: Option<&Env>, ctes: Option<&Ctes>) -> Result<()> {
        let name = function_name(&f.name)?;
        if !ALLOWED_FUNCTIONS.contains(&name.as_str()) {
            if DENIED_PREFIXES
                .iter()
                .any(|prefix| name.starts_with(prefix))
            {
                return reject(format!(
                    "{name}() isn't allowed: it can read files, settings, other databases or whole rows, wait, or change something."
                ));
            }
            return reject(format!(
                "{name}() isn't on the list of functions this source's read-only check allows."
            ));
        }
        if f.uses_odbc_syntax || !matches!(f.parameters, FunctionArguments::None) {
            return Err(unsupported("This function syntax"));
        }
        match &f.args {
            FunctionArguments::None => {}
            FunctionArguments::Subquery(_) => {
                return Err(unsupported("A function over a subquery"));
            }
            FunctionArguments::List(list) => {
                for arg in &list.args {
                    let arg = match arg {
                        FunctionArg::Unnamed(arg) | FunctionArg::Named { arg, .. } => arg,
                        FunctionArg::ExprNamed { .. } => {
                            return Err(unsupported("This named argument"));
                        }
                    };
                    match arg {
                        FunctionArgExpr::Expr(expr) => self.expr(expr, env, ctes)?,
                        FunctionArgExpr::Wildcard if name == "count" => {}
                        FunctionArgExpr::Wildcard
                        | FunctionArgExpr::WildcardWithOptions(_)
                        | FunctionArgExpr::QualifiedWildcard(_) => {
                            return Err(name_the_columns());
                        }
                    }
                }
                for clause in &list.clauses {
                    match clause {
                        FunctionArgumentClause::OrderBy(items) => {
                            for item in items {
                                sort_order(item)?;
                                self.expr(&item.expr, env, ctes)?;
                            }
                        }
                        FunctionArgumentClause::IgnoreOrRespectNulls(_) => {}
                        _ => return Err(unsupported("This function clause")),
                    }
                }
            }
        }
        if let Some(filter) = &f.filter {
            self.expr(filter, env, ctes)?;
        }
        if let Some(WindowType::WindowSpec(spec)) = &f.over {
            self.window(spec, env, ctes)?;
        }
        for item in &f.within_group {
            sort_order(item)?;
            self.expr(&item.expr, env, ctes)?;
        }
        Ok(())
    }

    fn window(&mut self, spec: &WindowSpec, env: Option<&Env>, ctes: Option<&Ctes>) -> Result<()> {
        for expr in &spec.partition_by {
            self.expr(expr, env, ctes)?;
        }
        for item in &spec.order_by {
            sort_order(item)?;
            self.expr(&item.expr, env, ctes)?;
        }
        if let Some(frame) = &spec.window_frame {
            for bound in std::iter::once(&frame.start_bound).chain(frame.end_bound.as_ref()) {
                if let WindowFrameBound::Preceding(Some(expr))
                | WindowFrameBound::Following(Some(expr)) = bound
                {
                    self.expr(expr, env, ctes)?;
                }
            }
        }
        Ok(())
    }
}

fn ambiguous(name: &str) -> Rejected {
    Rejected(format!(
        "{name} is ambiguous: qualify it with its table or alias, such as contacts.{name}."
    ))
}

fn visible(level: Level, name: &str) -> Result<()> {
    match level {
        Level::Visible => Ok(()),
        Level::Masked(_) => Err(masked_use(name)),
        Level::Hidden => Err(unknown_column(name)),
    }
}

fn visible_output(output: &Out) -> Result<()> {
    visible(
        output.level,
        output.name.as_deref().unwrap_or("This column"),
    )
}

fn output_at(outputs: &[Out], position: usize) -> Result<&Out> {
    outputs
        .get(position.wrapping_sub(1))
        .ok_or_else(|| Rejected(format!("There is no output column {position}.")))
}

/// A whole number written on its own: an output column's position in GROUP BY and ORDER BY.
fn position(expr: &Expr) -> Option<usize> {
    match expr {
        Expr::Value(value) => match &value.value {
            Value::Number(number, _) => number.parse().ok(),
            _ => None,
        },
        _ => None,
    }
}

/// A column reference on its own, maybe in parentheses.
fn bare(expr: &Expr) -> Option<&[Ident]> {
    match expr {
        Expr::Identifier(id) => Some(std::slice::from_ref(id)),
        Expr::CompoundIdentifier(parts) => Some(parts),
        Expr::Nested(inner) => bare(inner),
        _ => None,
    }
}

/// The name Postgres gives an output column without an alias, where the check needs it.
fn output_name(expr: &Expr) -> Option<String> {
    match expr {
        Expr::Identifier(id) => Some(ident(id)),
        Expr::CompoundIdentifier(parts) => parts.last().map(ident),
        Expr::Nested(inner) => output_name(inner),
        Expr::Cast { expr, .. } => output_name(expr),
        Expr::Function(function) => function_name(&function.name).ok(),
        _ => None,
    }
}

fn function_name(name: &ObjectName) -> Result<String> {
    let parts = name_parts(name).ok_or_else(|| unsupported("This function name"))?;
    match parts.as_slice() {
        [function] => Ok(ident(function)),
        [schema, function] if ident(schema) == "pg_catalog" => Ok(ident(function)),
        _ => reject(format!(
            "{name}() isn't allowed: only Postgres' own functions are, by their plain names."
        )),
    }
}

/// Casts to `regclass`, `regproc` and the like look up the database's own objects.
fn refuse_reg_type(data_type: &str) -> Result<()> {
    let data_type = data_type.trim().to_ascii_lowercase();
    if data_type.starts_with("reg") {
        return reject(format!("Casts to {data_type} aren't allowed."));
    }
    Ok(())
}

fn binary_allowed(op: &BinaryOperator) -> bool {
    use BinaryOperator::*;
    matches!(
        op,
        Plus | Minus
            | Multiply
            | Divide
            | Modulo
            | StringConcat
            | Gt
            | Lt
            | GtEq
            | LtEq
            | Eq
            | NotEq
            | And
            | Or
            | BitwiseOr
            | BitwiseAnd
            | PGBitwiseXor
            | PGBitwiseShiftLeft
            | PGBitwiseShiftRight
            | PGExp
            | PGOverlap
            | PGRegexMatch
            | PGRegexIMatch
            | PGRegexNotMatch
            | PGRegexNotIMatch
            | PGLikeMatch
            | PGILikeMatch
            | PGNotLikeMatch
            | PGNotILikeMatch
            | PGStartsWith
            | Arrow
            | LongArrow
            | HashArrow
            | HashLongArrow
            | AtAt
            | AtArrow
            | ArrowAt
            | HashMinus
            | AtQuestion
            | Question
            | QuestionAnd
            | QuestionPipe
            | Overlaps
    )
}

/// A table's columns, or None when the asker can see none of them: such a table doesn't exist
/// for them (not even its row count).
fn table_rel(table: &CatalogTable, name: &str) -> Option<Rel> {
    if table.columns.iter().all(|col| col.level == Level::Hidden) {
        return None;
    }
    Some(Rel {
        alias: Some(name.to_string()),
        columns: table
            .columns
            .iter()
            .map(|col| Col {
                name: col.name.clone(),
                level: col.level,
            })
            .collect(),
    })
}

/// ORDER BY … USING sorts with an operator the query picks, which the operator allowlist never sees.
fn sort_order(item: &OrderByExpr) -> Result<()> {
    if let Some(OrderBySort::Using(_)) = &item.options.sort {
        return Err(unsupported("ORDER BY … USING"));
    }
    Ok(())
}

fn rename(mut outputs: Vec<Out>, alias: &TableAlias) -> Result<Vec<Out>> {
    if alias.at.is_some() {
        return Err(unsupported("AT in an alias"));
    }
    if alias.columns.len() > outputs.len() {
        return reject(format!(
            "{} names more columns than its query has.",
            alias.name.value
        ));
    }
    for (output, column) in outputs.iter_mut().zip(&alias.columns) {
        if column.data_type.is_some() {
            return Err(unsupported("A column type in an alias"));
        }
        output.name = Some(ident(&column.name));
    }
    Ok(outputs)
}

fn aliased(mut rel: Rel, alias: &TableAlias) -> Result<Rel> {
    if alias.at.is_some() {
        return Err(unsupported("AT in an alias"));
    }
    if alias.columns.len() > rel.columns.len() {
        return reject(format!(
            "{} names more columns than its table has.",
            alias.name.value
        ));
    }
    for (col, column) in rel.columns.iter_mut().zip(&alias.columns) {
        if column.data_type.is_some() {
            return Err(unsupported("A column type in an alias"));
        }
        col.name = ident(&column.name);
    }
    rel.alias = Some(ident(&alias.name));
    Ok(rel)
}

fn push_rel(scope: &mut Scope, rel: Rel) -> Result<()> {
    if let Some(alias) = &rel.alias
        && scope
            .rels
            .iter()
            .any(|known| known.alias.as_deref() == Some(alias.as_str()))
    {
        return reject(format!(
            "{alias} appears twice in FROM: give one of them another alias."
        ));
    }
    scope.rels.push(rel);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn col(name: &str, level: Level) -> CatalogColumn {
        CatalogColumn {
            name: name.into(),
            level,
        }
    }

    /// An invented SaaS company's tables, as one audience sees them.
    fn catalog() -> Catalog {
        use Level::*;
        Catalog {
            tables: vec![
                CatalogTable {
                    schema: "public".into(),
                    name: "accounts".into(),
                    columns: vec![
                        col("id", Visible),
                        col("name", Visible),
                        col("plan", Visible),
                        col("seats", Visible),
                        col("created_at", Visible),
                        col("tax_id", Hidden),
                    ],
                },
                CatalogTable {
                    schema: "public".into(),
                    name: "contacts".into(),
                    columns: vec![
                        col("id", Visible),
                        col("account_id", Visible),
                        col("first_name", Visible),
                        col("email", Masked(Mask::Email)),
                        col("phone", Masked(Mask::Phone)),
                        col("ssn", Hidden),
                        col("tags", Visible),
                    ],
                },
                CatalogTable {
                    schema: "public".into(),
                    name: "invoices".into(),
                    columns: vec![
                        col("id", Visible),
                        col("account_id", Visible),
                        col("amount_cents", Visible),
                        col("status", Visible),
                        // Invoices have an email column too: the billing address.
                        col("email", Visible),
                    ],
                },
                CatalogTable {
                    schema: "public".into(),
                    name: "audit_log".into(),
                    columns: vec![col("id", Hidden), col("detail", Hidden)],
                },
                CatalogTable {
                    schema: "billing".into(),
                    name: "cards".into(),
                    columns: vec![col("id", Visible), col("number", Masked(Mask::Card))],
                },
            ],
        }
    }

    fn options() -> Options {
        Options {
            schemas: vec!["public".into(), "billing".into()],
            qualified_tables: true,
        }
    }

    fn run(sql: &str) -> Result<Checked> {
        let parsed = parse(sql)?;
        check(&parsed, &catalog(), &options())
    }

    fn masks(sql: &str) -> Vec<Option<Mask>> {
        match run(sql) {
            Ok(checked) => checked.masks,
            Err(error) => panic!("{sql}\n  was refused: {error}"),
        }
    }

    /// Queries that must pass, with the mask of each output column.
    #[test]
    fn allows_reads_that_keep_masked_columns_masked() {
        let e = Some(Mask::Email);
        let cases: &[(&str, &[Option<Mask>])] = &[
            ("SELECT id, name FROM accounts", &[None, None]),
            (
                "SELECT id, email FROM contacts ORDER BY id LIMIT 5",
                &[None, e],
            ),
            (
                "SELECT c.email AS e, a.name FROM contacts c JOIN accounts a ON a.id = c.account_id WHERE a.plan = 'pro'",
                &[e, None],
            ),
            ("SELECT (email) FROM contacts", &[e]),
            ("SELECT email FROM (SELECT email FROM contacts) s", &[e]),
            (
                "SELECT s.e FROM (SELECT email AS e, id FROM contacts WHERE id > 3) AS s ORDER BY s.id",
                &[e],
            ),
            (
                "WITH c AS (SELECT id, email FROM contacts) SELECT email, id FROM c WHERE id < 10",
                &[e, None],
            ),
            (
                "WITH c AS (SELECT email FROM contacts) SELECT count(*) FROM c",
                &[None],
            ),
            (
                "SELECT email FROM contacts UNION ALL SELECT email FROM invoices",
                &[e],
            ),
            (
                "SELECT email FROM contacts UNION ALL SELECT phone FROM contacts",
                &[Some(Mask::Full)],
            ),
            ("SELECT number FROM billing.cards", &[Some(Mask::Card)]),
            ("SELECT number FROM cards", &[Some(Mask::Card)]),
            (
                "SELECT a.name, count(c.id) AS contacts FROM accounts a LEFT JOIN contacts c ON c.account_id = a.id GROUP BY a.name ORDER BY 2 DESC",
                &[None, None],
            ),
            (
                "SELECT plan, sum(seats) FILTER (WHERE seats > 5), avg(seats)::int FROM accounts GROUP BY plan HAVING count(*) > 1",
                &[None, None, None],
            ),
            (
                "SELECT id, email, row_number() OVER (PARTITION BY account_id ORDER BY id) FROM contacts",
                &[None, e, None],
            ),
            (
                "SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY amount_cents) FROM invoices",
                &[None],
            ),
            (
                "SELECT string_agg(name, ', ' ORDER BY name) FROM accounts",
                &[None],
            ),
            (
                "SELECT date_trunc('month', created_at) AS month, count(*) FROM accounts GROUP BY month ORDER BY month",
                &[None, None],
            ),
            (
                "SELECT extract(year FROM created_at), now() - interval '7 days', current_date FROM accounts",
                &[None, None, None],
            ),
            (
                "SELECT id FROM accounts WHERE id IN (SELECT account_id FROM contacts WHERE first_name ILIKE 'j%')",
                &[None],
            ),
            (
                "SELECT id FROM accounts a WHERE EXISTS (SELECT 1 FROM invoices i WHERE i.account_id = a.id AND i.status = 'paid')",
                &[None],
            ),
            (
                "SELECT id, (SELECT max(amount_cents) FROM invoices i WHERE i.account_id = a.id) FROM accounts a",
                &[None, None],
            ),
            (
                "SELECT c.email FROM contacts c, LATERAL (SELECT max(amount_cents) AS m FROM invoices i WHERE i.account_id = c.account_id) x WHERE x.m > 100",
                &[e],
            ),
            (
                "SELECT account_id, contacts.email FROM contacts JOIN invoices USING (account_id)",
                &[None, e],
            ),
            ("SELECT DISTINCT plan FROM accounts", &[None]),
            (
                "SELECT coalesce(name, 'none'), upper(left(plan, 3)), length(name) FROM accounts",
                &[None, None, None],
            ),
            (
                "SELECT name FROM accounts WHERE created_at > DATE '2026-01-01' AND seats BETWEEN 1 AND 10",
                &[None],
            ),
            ("SELECT tags[1] FROM contacts", &[None]),
            ("SELECT pg_catalog.lower(name) FROM accounts", &[None]),
            ("SELECT '\\', email FROM contacts", &[None, e]),
            ("SELECT id FROM accounts LIMIT 10 OFFSET 5", &[None]),
            (
                "SELECT id FROM accounts ORDER BY id FETCH FIRST 3 ROWS ONLY",
                &[None],
            ),
            (
                "SELECT name FROM accounts INTERSECT SELECT first_name FROM contacts",
                &[None],
            ),
            ("SELECT email, id FROM contacts WHERE id = 1;", &[e, None]),
            ("select EMAIL from CONTACTS", &[e]),
            ("SELECT ALL id, email FROM contacts", &[None, e]),
            (
                "SELECT id FROM contacts WHERE first_name LIKE 'a!%' ESCAPE '!'",
                &[None],
            ),
            ("SELECT ~seats FROM accounts", &[None]),
            ("SELECT id FROM accounts WHERE id NOT IN (1, 2)", &[None]),
        ];
        for (sql, expected) in cases {
            assert_eq!(masks(sql), *expected, "{sql}");
        }
    }

    /// Attacks that must be refused, each with a word the message must contain.
    #[test]
    fn refuses_every_way_around_masking() {
        let cases: &[(&str, &str)] = &[
            // Inference through WHERE, JOIN, GROUP BY, ORDER BY and HAVING.
            ("SELECT id FROM contacts WHERE email LIKE 'a%'", "masked"),
            (
                "SELECT id FROM contacts WHERE email = 'kendall@acme.example'",
                "masked",
            ),
            ("SELECT id FROM contacts WHERE email IS NOT NULL", "masked"),
            (
                "SELECT c.id FROM contacts c JOIN invoices i ON i.email = c.email",
                "masked",
            ),
            (
                "SELECT id FROM contacts JOIN invoices USING (email)",
                "masked",
            ),
            ("SELECT count(*) FROM contacts GROUP BY email", "masked"),
            ("SELECT email, count(*) FROM contacts GROUP BY 1", "masked"),
            ("SELECT id FROM contacts ORDER BY email", "masked"),
            ("SELECT email FROM contacts ORDER BY 1", "masked"),
            ("SELECT email AS id FROM contacts ORDER BY id", "masked"),
            ("SELECT id FROM contacts c ORDER BY c.email", "masked"),
            (
                "SELECT account_id FROM contacts GROUP BY account_id HAVING max(email) > 'm'",
                "masked",
            ),
            (
                "SELECT id, row_number() OVER (ORDER BY email) FROM contacts",
                "masked",
            ),
            (
                "SELECT id, rank() OVER w FROM contacts WINDOW w AS (PARTITION BY phone)",
                "masked",
            ),
            (
                "SELECT email FROM contacts LIMIT (SELECT count(*) FROM contacts WHERE email LIKE 'a%')",
                "masked",
            ),
            // Functions and casts.
            ("SELECT length(email) FROM contacts", "masked"),
            ("SELECT substr(email, 1, 3) FROM contacts", "masked"),
            ("SELECT email::text FROM contacts", "masked"),
            ("SELECT CAST(phone AS varchar) FROM contacts", "masked"),
            ("SELECT email || '' FROM contacts", "masked"),
            ("SELECT lower(email) FROM contacts", "masked"),
            ("SELECT email COLLATE \"C\" FROM contacts", "masked"),
            (
                "SELECT CASE WHEN email LIKE 'a%' THEN 1 ELSE 0 END FROM contacts",
                "masked",
            ),
            ("SELECT coalesce(email, '') FROM contacts", "masked"),
            ("SELECT position('@' IN email) FROM contacts", "masked"),
            (
                "SELECT substring(email FROM 1 FOR 2) FROM contacts",
                "masked",
            ),
            ("SELECT email::int FROM contacts", "masked"),
            // Aggregates.
            ("SELECT count(DISTINCT email) FROM contacts", "masked"),
            ("SELECT count(email) FROM contacts", "masked"),
            ("SELECT string_agg(email, ',') FROM contacts", "masked"),
            ("SELECT max(email) FROM contacts", "masked"),
            ("SELECT DISTINCT email FROM contacts", "DISTINCT"),
            (
                "SELECT DISTINCT ON (account_id) email FROM contacts",
                "DISTINCT",
            ),
            // SELECT * and t.*.
            ("SELECT * FROM contacts", "Name the columns"),
            ("SELECT c.* FROM contacts c", "Name the columns"),
            ("SELECT count(c.*) FROM contacts c", "Name the columns"),
            ("TABLE contacts", ""),
            // Aliases, subqueries, CTEs and set operations.
            (
                "SELECT e FROM (SELECT email AS e FROM contacts) s WHERE e LIKE 'a%'",
                "masked",
            ),
            (
                "SELECT s.x FROM (SELECT length(email) AS x FROM contacts) s",
                "masked",
            ),
            (
                "WITH c AS (SELECT email AS id FROM contacts) SELECT id FROM c ORDER BY id",
                "masked",
            ),
            (
                "WITH c AS (SELECT email FROM contacts) SELECT email FROM c WHERE email > 'm'",
                "masked",
            ),
            (
                "SELECT email FROM (SELECT email FROM contacts ORDER BY email LIMIT 1) s",
                "masked",
            ),
            ("SELECT (SELECT email FROM contacts LIMIT 1)", "subquery"),
            (
                "SELECT id FROM accounts WHERE name IN (SELECT email FROM contacts)",
                "subquery",
            ),
            (
                "SELECT id FROM accounts a WHERE EXISTS (SELECT email FROM contacts c WHERE c.account_id = a.id)",
                "subquery",
            ),
            (
                "SELECT id FROM contacts c WHERE EXISTS (SELECT 1 FROM invoices i WHERE i.email = c.email)",
                "masked",
            ),
            (
                "SELECT email FROM contacts UNION SELECT email FROM invoices",
                "UNION ALL",
            ),
            (
                "SELECT email FROM contacts INTERSECT SELECT email FROM invoices",
                "UNION ALL",
            ),
            (
                "SELECT email FROM contacts EXCEPT SELECT email FROM invoices",
                "UNION ALL",
            ),
            (
                "(SELECT email FROM contacts UNION ALL SELECT email FROM invoices) ORDER BY 1",
                "masked",
            ),
            (
                "SELECT x FROM (SELECT email FROM contacts) s(x) GROUP BY x",
                "masked",
            ),
            // Whole-row references.
            ("SELECT t FROM contacts t", "Name the columns"),
            ("SELECT contacts FROM contacts", "Name the columns"),
            ("SELECT to_jsonb(t) FROM contacts t", "isn't allowed"),
            ("SELECT row_to_json(t) FROM contacts t", "isn't allowed"),
            ("SELECT json_agg(c) FROM contacts c", "isn't allowed"),
            ("SELECT ROW(c.*) FROM contacts c", ""),
            ("SELECT (c).email FROM contacts c", ""),
            // Hidden columns don't exist.
            ("SELECT ssn FROM contacts", "Unknown column ssn"),
            (
                "SELECT id FROM contacts WHERE ssn = '1'",
                "Unknown column ssn",
            ),
            ("SELECT c.ssn FROM contacts c", "has no column ssn"),
            (
                "SELECT count(*) FROM contacts GROUP BY ssn",
                "Unknown column ssn",
            ),
            (
                "SELECT id AS ssn FROM contacts GROUP BY ssn",
                "Unknown column ssn",
            ),
            (
                "SELECT id FROM accounts a WHERE EXISTS (SELECT 1 FROM contacts WHERE ssn = a.name)",
                "Unknown column ssn",
            ),
            // A hidden column hides an outer one of the same name, as Postgres resolves it.
            (
                "SELECT id FROM accounts WHERE id IN (SELECT id FROM contacts WHERE ssn IS NULL)",
                "Unknown column ssn",
            ),
            ("SELECT tax_id FROM accounts", "Unknown column tax_id"),
            ("SELECT count(*) FROM audit_log", "Unknown table audit_log"),
            // Tables outside the source, and the system catalogs.
            ("SELECT usename FROM pg_user", "Unknown table pg_user"),
            ("SELECT rolname FROM pg_catalog.pg_roles", "Unknown table"),
            (
                "SELECT table_name FROM information_schema.tables",
                "Unknown table",
            ),
            ("SELECT id FROM other.accounts", "Unknown table"),
            ("SELECT id FROM generate_series(1, 10) id", ""),
            ("SELECT x FROM unnest(ARRAY[1, 2]) x", ""),
            // Dangerous functions.
            ("SELECT pg_sleep(10)", "isn't allowed"),
            (
                "SELECT id FROM accounts WHERE pg_sleep(1) IS NULL",
                "isn't allowed",
            ),
            (
                "SELECT dblink('host=elsewhere', 'SELECT 1')",
                "isn't allowed",
            ),
            ("SELECT lo_import('/etc/passwd')", "isn't allowed"),
            ("SELECT pg_read_file('/etc/passwd')", "isn't allowed"),
            (
                "SELECT set_config('role', 'postgres', false)",
                "isn't allowed",
            ),
            ("SELECT current_setting('data_directory')", "isn't allowed"),
            (
                "SELECT query_to_xml('SELECT email FROM contacts', true, true, '')",
                "isn't allowed",
            ),
            ("SELECT nextval('accounts_id_seq')", "isn't allowed"),
            (
                "SELECT public.my_function(id) FROM accounts",
                "Postgres' own functions",
            ),
            ("SELECT random() FROM accounts", "list of functions"),
            ("SELECT 'pg_shadow'::regclass", "regclass"),
            // Writes, locks and more than one statement.
            ("DELETE FROM contacts", "read-only"),
            ("UPDATE contacts SET email = ''", "read-only"),
            ("INSERT INTO accounts (name) VALUES ('x')", "read-only"),
            (
                "SELECT id FROM accounts; DELETE FROM accounts",
                "one statement",
            ),
            ("SELECT id FROM accounts FOR UPDATE", "Locking"),
            ("SELECT id FROM accounts FOR SHARE", "Locking"),
            ("SELECT id INTO copy FROM accounts", "INTO"),
            (
                "WITH gone AS (DELETE FROM contacts RETURNING id) SELECT id FROM gone",
                "read-only",
            ),
            (
                "WITH RECURSIVE r AS (SELECT 1 AS n UNION ALL SELECT n + 1 FROM r) SELECT n FROM r",
                "RECURSIVE",
            ),
            ("SET ROLE postgres", "SELECT"),
            ("COPY contacts TO '/tmp/x'", "SELECT"),
            ("EXPLAIN SELECT email FROM contacts", "SELECT"),
            ("SELECT id FROM accounts WHERE id = $1", "Parameters"),
            // Ambiguity and joins the check can't follow.
            ("SELECT id FROM accounts, contacts", "ambiguous"),
            (
                "SELECT account_id, email FROM contacts JOIN invoices USING (account_id)",
                "ambiguous",
            ),
            ("SELECT id FROM contacts NATURAL JOIN invoices", "NATURAL"),
            ("SELECT x.id FROM accounts x, contacts x", "twice"),
            ("SELECT nothing FROM accounts", "Unknown column nothing"),
            ("SELECT id FROM nowhere", "Unknown table nowhere"),
            ("", "Write a query"),
            // Syntax the parser reads since sqlparser 0.60.
            (
                "SELECT id FROM contacts WHERE first_name LIKE 'a%' ESCAPE email",
                "ESCAPE",
            ),
            (
                "SELECT id FROM contacts WHERE first_name ILIKE 'a%' ESCAPE (SELECT email FROM contacts LIMIT 1)",
                "ESCAPE",
            ),
            ("SELECT id FROM accounts ORDER BY id USING <", "USING"),
            (
                "SELECT string_agg(name, ',' ORDER BY name USING >) FROM accounts",
                "USING",
            ),
            (
                "SELECT id, row_number() OVER (ORDER BY id USING <) FROM accounts",
                "USING",
            ),
            ("SELECT id FROM ONLY accounts", "table option"),
            ("SELECT id FROM accounts *", "table option"),
            (
                "SELECT a.id FROM accounts a JOIN invoices i USING (id) AS j",
                "USING",
            ),
            (
                "SELECT id FROM accounts WHERE id IN UNNEST(ARRAY[1])",
                "expression",
            ),
        ];
        for (sql, word) in cases {
            match run(sql) {
                Ok(checked) => panic!("{sql}\n  passed with masks {:?}", checked.masks),
                Err(Rejected(message)) => {
                    assert!(message.contains(word), "{sql}\n  said: {message}")
                }
            }
        }
    }

    #[test]
    fn leaves_out_the_schema_under_database_roles() {
        let options = Options {
            schemas: vec!["otterflo_support".into()],
            qualified_tables: false,
        };
        let mut catalog = catalog();
        for table in &mut catalog.tables {
            table.schema = "otterflo_support".into();
        }
        let parsed = parse("SELECT email FROM public.contacts").unwrap();
        let error = check(&parsed, &catalog, &options).unwrap_err();
        assert!(error.0.contains("Leave out the schema"), "{error}");
        let parsed = parse("SELECT email FROM contacts").unwrap();
        assert_eq!(
            check(&parsed, &catalog, &options).unwrap().masks,
            vec![Some(Mask::Email)]
        );
    }

    #[test]
    fn finds_every_table_a_query_names() {
        let parsed = parse(
            "WITH x AS (SELECT id FROM accounts) SELECT c.id FROM contacts c JOIN billing.cards k ON true WHERE c.id IN (SELECT id FROM \"Invoices\") AND EXISTS (SELECT 1 FROM x)",
        )
        .unwrap();
        let mut found = parsed.relations();
        found.sort();
        assert_eq!(
            found,
            vec![
                (None, "Invoices".to_string()),
                (None, "accounts".to_string()),
                (None, "contacts".to_string()),
                (None, "x".to_string()),
                (Some("billing".to_string()), "cards".to_string()),
            ]
        );
    }

    #[test]
    fn refuses_queries_that_are_too_long_or_too_deep() {
        let long = format!(
            "SELECT {} FROM accounts",
            "1 + ".repeat(MAX_SQL_CHARS / 4) + "1"
        );
        assert!(run(&long).unwrap_err().0.contains("longer than"));
        let deep = format!(
            "SELECT {}1{} FROM accounts",
            "(".repeat(300),
            ")".repeat(300)
        );
        assert!(run(&deep).is_err());
    }
}
