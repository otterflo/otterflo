/*
 * Every kind's register.ts (./cad/register.ts, ./pcb/register.ts), loaded once. Import this file
 * where a kind's View or label is needed; ./registry.ts can't load them itself, as each
 * register.ts imports it.
 */
import.meta.glob("./*/register.ts", { eager: true });
