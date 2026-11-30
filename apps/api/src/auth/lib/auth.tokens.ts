/** Injection token for the Better Auth instance (`Auth`). */
export const AUTH = Symbol('AUTH');

/** Injection token for Better Auth's Postgres pool (TypeORM keeps its own). */
export const AUTH_PG_POOL = Symbol('AUTH_PG_POOL');

/** Injection token for the sign-up gate (`SignupGate`, signup-gate.ts). */
export const SIGNUP_GATE = Symbol('SIGNUP_GATE');
