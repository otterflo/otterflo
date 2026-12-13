import { pcbKind } from "./kind";
import { registerDesignKind } from "../registry";

// Loaded by the kinds' loader (import.meta.glob over kinds/*/register.ts).
registerDesignKind(pcbKind);
