import { closeFootprints, findFootprint, footprintNames } from "./footprints/library.js";
import type { Check, FootprintDef, Netlist, NetlistNet, NetlistPart } from "./types.js";

/*
 * The circuit API: what circuit.js receives as `pcb`. Parts with footprints and named pins, nets
 * by name, connections between pins. Mistakes throw a CircuitError whose message says what is
 * allowed; the runtime adds the line in circuit.js.
 */

export class CircuitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CircuitError";
  }
}

export interface Pin {
  readonly kind: "pin";
  readonly ref: string;
  readonly number: string;
  readonly name?: string;
  readonly part: Part;
  toString(): string;
}

export interface Part {
  readonly kind: "part";
  readonly ref: string;
  readonly footprint: string;
  readonly value?: string;
  readonly mpn?: string;
  /** A pin by number (1, "1") or name ("VCC", "EP"). */
  pin(id: string | number): Pin;
  /** Every pin with this name (a QFN's several GND pins). */
  pinsNamed(name: string): Pin[];
  /** Pins by number and by name: `U1.pins.VCC`, `U1.pins[8]`. */
  readonly pins: Readonly<Record<string, Pin>>;
  toString(): string;
}

export interface Net {
  readonly kind: "net";
  readonly name: string;
  readonly power: boolean;
  /** Adds pins (or other nets' pins) to this net. Returns the net. */
  connect(...items: Connectable[]): Net;
  toString(): string;
}

export type Connectable = Pin | Net | string | Connectable[];

export interface PartOptions {
  ref?: string;
  footprint: string;
  value?: string;
  mpn?: string;
  /** Pin names by number (`{ 1: "VDD", 2: "GND" }`), or in order (`["VDD", "GND"]`). */
  pins?: Record<string | number, string> | string[];
  description?: string;
  datasheet?: string;
  /** Do not populate: left off the BOM and pick-and-place. */
  dnp?: boolean;
}

export interface Pcb {
  part(options: PartOptions): Part;
  net(name: string, pins?: Connectable[], options?: { power?: boolean }): Net;
  power(name: string, pins?: Connectable[]): Net;
  connect(...items: Connectable[]): Net;
  /** Footprint names the library has. */
  footprints(): string[];
}

const PART_KEYS = ["ref", "footprint", "value", "mpn", "pins", "description", "datasheet", "dnp"];
const POWER_NAME = /^(?:[ADP]?GND[AD]?|VSS[AD]?|VDD[AD]?|VCC[AQ]?|VEE|VBUS|VIN|VBAT|VSYS|VREF|VOUT|[+-]?\d+V\d*|[+-]?\d+V|V\d+V\d*|[+-]\d+(?:\.\d+)?V)$/i;

/** Names that read as power nets: GND, VCC, VDD, 3V3, +5V, VBUS, … */
export function isPowerName(name: string): boolean {
  return POWER_NAME.test(name);
}

function refPrefix(footprint: string): string {
  if (/^R_/.test(footprint)) return "R";
  if (/^C_/.test(footprint)) return "C";
  if (/^L_/.test(footprint)) return "L";
  if (/^(LED|D)_/.test(footprint)) return "D";
  if (/^PinHeader/.test(footprint)) return "J";
  if (/^MountingHole/.test(footprint)) return "H";
  if (/^TestPoint/.test(footprint)) return "TP";
  return "U";
}

interface PartRecord {
  ref: string;
  fp: FootprintDef;
  options: PartOptions;
  names: Record<string, string>;
  handle: Part;
}

/** Builds a circuit: `const { pcb, finish } = createCircuit()`, run the user's function, then `finish()`. */
export function createCircuit(): { pcb: Pcb; finish(): { netlist: Netlist; checks: Check[] } } {
  const parts: PartRecord[] = [];
  const byRef = new Map<string, PartRecord>();
  const nets = new Map<string, { name: string; power: boolean; order: number }>();
  // Union-find over pins ("p:R1:2") and named nets ("n:GND").
  const parent = new Map<string, string>();
  const order = new Map<string, number>();
  let counter = 0;

  const find = (x: string): string => {
    if (!parent.has(x)) {
      parent.set(x, x);
      order.set(x, counter++);
    }
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    let c = x;
    while (parent.get(c) !== r) {
      const n = parent.get(c)!;
      parent.set(c, r);
      c = n;
    }
    return r;
  };
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return;
    if (order.get(ra)! <= order.get(rb)!) parent.set(rb, ra);
    else parent.set(ra, rb);
  };

  function describePins(rec: PartRecord): string {
    return rec.fp.pads
      .filter((p) => !p.npth)
      .map((p) => (rec.names[p.number] ? `${p.number} ${rec.names[p.number]}` : p.number))
      .join(", ");
  }

  function makePin(rec: PartRecord, number: string): Pin {
    const name = rec.names[number];
    const pin: Pin = {
      kind: "pin",
      ref: rec.ref,
      number,
      name,
      get part() {
        return rec.handle;
      },
      toString: () => `${rec.ref}.${name ?? number}`,
    };
    return Object.freeze(pin);
  }

  function ensureNet(name: string, power: boolean | undefined): Net {
    if (typeof name !== "string" || !name.trim()) throw new CircuitError("pcb.net: a net needs a name, such as pcb.net(\"VCC\", [U1.pin(8)])");
    const key = name.trim();
    if (!/^[A-Za-z0-9_+\-./$~()]+$/.test(key)) throw new CircuitError(`pcb.net: "${key}" isn't a usable net name: use letters, digits and _ + - . /`);
    let rec = nets.get(key);
    if (!rec) {
      rec = { name: key, power: power ?? isPowerName(key), order: nets.size };
      nets.set(key, rec);
      find(`n:${key}`);
    } else if (power) rec.power = true;
    return netHandle(key);
  }

  function netHandle(name: string): Net {
    const handle: Net = {
      kind: "net",
      name,
      get power() {
        return nets.get(name)!.power;
      },
      connect(...items: Connectable[]) {
        for (const key of keysOf(items, `${name}.connect`)) union(`n:${name}`, key);
        return handle;
      },
      toString: () => name,
    };
    return handle;
  }

  function keysOf(items: Connectable[], where: string): string[] {
    const out: string[] = [];
    const walk = (item: unknown) => {
      if (Array.isArray(item)) {
        item.forEach(walk);
        return;
      }
      if (typeof item === "string") {
        ensureNet(item, undefined);
        out.push(`n:${item.trim()}`);
        return;
      }
      if (item && typeof item === "object" && (item as Pin).kind === "pin") {
        const pin = item as Pin;
        out.push(`p:${pin.ref}:${pin.number}`);
        return;
      }
      if (item && typeof item === "object" && (item as Net).kind === "net") {
        out.push(`n:${(item as Net).name}`);
        return;
      }
      if (item && typeof item === "object" && (item as Part).kind === "part") {
        const part = item as Part;
        throw new CircuitError(`${where}: got the part ${part.ref}, not one of its pins: use ${part.ref}.pin(1) or ${part.ref}.pin("name")`);
      }
      throw new CircuitError(`${where}: expected pins, nets or net names, got ${item === undefined ? "undefined" : JSON.stringify(item)}`);
    };
    walk(items);
    return out;
  }

  const pcb: Pcb = {
    part(options: PartOptions) {
      if (!options || typeof options !== "object") throw new CircuitError('pcb.part: pass an object, such as pcb.part({ ref: "R1", footprint: "R_0805", value: "10k" })');
      for (const key of Object.keys(options)) {
        if (!PART_KEYS.includes(key)) throw new CircuitError(`pcb.part: unknown option "${key}". Allowed: ${PART_KEYS.join(", ")}`);
      }
      if (typeof options.footprint !== "string" || !options.footprint) {
        throw new CircuitError(`pcb.part${options.ref ? ` (${options.ref})` : ""}: footprint is required, such as "R_0805" or "SOIC-8"`);
      }
      const fp = findFootprint(options.footprint);
      if (!fp) {
        throw new CircuitError(`Unknown footprint "${options.footprint}"${options.ref ? ` for ${options.ref}` : ""}. Close names: ${closeFootprints(options.footprint).join(", ")}`);
      }
      let ref = options.ref?.trim();
      if (ref !== undefined) {
        if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(ref)) throw new CircuitError(`pcb.part: "${ref}" isn't a reference designator: use letters then digits, such as R1 or U2`);
        if (byRef.has(ref)) throw new CircuitError(`pcb.part: there is already a part ${ref}`);
      } else {
        const prefix = refPrefix(fp.name);
        let n = 1;
        while (byRef.has(`${prefix}${n}`)) n++;
        ref = `${prefix}${n}`;
      }
      for (const key of ["value", "mpn", "description", "datasheet"] as const) {
        const v = options[key];
        if (v !== undefined && typeof v !== "string" && typeof v !== "number") throw new CircuitError(`pcb.part (${ref}): ${key} must be text`);
      }
      const numbers = new Set(fp.pads.filter((p) => !p.npth).map((p) => p.number));
      const names: Record<string, string> = { ...(fp.pinNames ?? {}) };
      if (options.pins !== undefined) {
        const given: [string, string][] = Array.isArray(options.pins)
          ? options.pins.map((n, i) => [String(i + 1), n] as [string, string])
          : Object.entries(options.pins).map(([k, v]) => [String(k), v] as [string, string]);
        for (const [num, name] of given) {
          if (!numbers.has(num)) {
            throw new CircuitError(`pcb.part (${ref}): pins names pin ${num}, but ${fp.name} has pins ${[...numbers].join(", ")}`);
          }
          if (typeof name !== "string" || !name) throw new CircuitError(`pcb.part (${ref}): pin ${num}'s name must be text`);
          names[num] = name;
        }
      }
      const rec = { ref, fp, options: { ...options, value: options.value === undefined ? undefined : String(options.value) }, names } as PartRecord;
      const pinMap: Record<string, Pin> = {};
      for (const num of numbers) pinMap[num] = makePin(rec, num);
      for (const [num, name] of Object.entries(names)) {
        if (numbers.has(num) && !(name in pinMap)) pinMap[name] = pinMap[num]!;
      }
      for (const [alias, num] of Object.entries(fp.pinAliases ?? {})) if (!(alias in pinMap)) pinMap[alias] = pinMap[num]!;
      const handle: Part = {
        kind: "part",
        ref,
        footprint: fp.name,
        value: rec.options.value,
        mpn: options.mpn,
        pins: Object.freeze(pinMap),
        pin(id: string | number) {
          if (id === undefined || id === null) throw new CircuitError(`${ref}.pin(): which pin? ${ref}'s pins: ${describePins(rec)}`);
          const key = String(id).trim();
          if (numbers.has(key)) return pinMap[key]!;
          const alias = fp.pinAliases?.[key];
          if (alias) return pinMap[alias]!;
          let matches = Object.entries(names).filter(([n, name]) => numbers.has(n) && name === key);
          if (!matches.length) matches = Object.entries(names).filter(([n, name]) => numbers.has(n) && name.toLowerCase() === key.toLowerCase());
          if (matches.length === 1) return pinMap[matches[0]![0]]!;
          if (matches.length > 1) {
            throw new CircuitError(`${ref} has ${matches.length} pins named ${key} (${matches.map(([n]) => n).join(", ")}): use ${ref}.pin(${matches[0]![0]}) or ${ref}.pinsNamed("${key}")`);
          }
          throw new CircuitError(`${ref} has no pin "${key}". Its pins: ${describePins(rec)}`);
        },
        pinsNamed(name: string) {
          const found = Object.entries(names)
            .filter(([n, v]) => numbers.has(n) && v.toLowerCase() === String(name).toLowerCase())
            .map(([n]) => pinMap[n]!);
          if (!found.length) throw new CircuitError(`${ref} has no pins named "${name}". Its pins: ${describePins(rec)}`);
          return found;
        },
        toString: () => ref!,
      };
      rec.handle = Object.freeze(handle);
      parts.push(rec);
      byRef.set(ref, rec);
      for (const num of numbers) find(`p:${ref}:${num}`);
      return rec.handle;
    },

    net(name: string, pins?: Connectable[], options?: { power?: boolean }) {
      const net = ensureNet(name, options?.power);
      if (pins !== undefined) {
        if (!Array.isArray(pins)) throw new CircuitError(`pcb.net("${name}", pins): pins must be a list, such as [U1.pin(8), C1.pin(1)]`);
        net.connect(...pins);
      }
      return net;
    },

    power(name: string, pins?: Connectable[]) {
      return pcb.net(name, pins, { power: true });
    },

    connect(...items: Connectable[]) {
      const keys = keysOf(items, "pcb.connect");
      if (keys.length < 2 && !keys.some((k) => k.startsWith("n:"))) throw new CircuitError("pcb.connect: give two or more pins to connect");
      for (const k of keys.slice(1)) union(keys[0]!, k);
      const root = find(keys[0]!);
      // The net the pins are on now, by name when the group has one.
      const named = [...nets.keys()].find((n) => find(`n:${n}`) === root);
      return named ? netHandle(named) : anonymous(root);
    },

    footprints() {
      return [...new Set(footprintNames())].sort();
    },
  };

  const anonymousNets = new Map<string, Net>();
  function anonymous(root: string): Net {
    const existing = anonymousNets.get(root);
    if (existing) return existing;
    const handle: Net = {
      kind: "net",
      get name() {
        return groupName(find(root));
      },
      power: false,
      connect(...items: Connectable[]) {
        for (const key of keysOf(items, "net.connect")) union(root, key);
        return handle;
      },
      toString: () => groupName(find(root)),
    };
    anonymousNets.set(root, handle);
    return handle;
  }

  function groupName(root: string): string {
    const named = [...nets.values()].filter((n) => find(`n:${n.name}`) === root).sort((a, b) => a.order - b.order);
    if (named.length) return named[0]!.name;
    let first: string | null = null;
    let best = Infinity;
    for (const [key] of parent) {
      if (key.startsWith("p:") && find(key) === root && order.get(key)! < best) {
        best = order.get(key)!;
        first = key;
      }
    }
    if (!first) return "Net";
    const [, ref, num] = first.split(":");
    return `Net-${ref}-${num}`;
  }

  return {
    pcb,
    finish() {
      const checks: Check[] = [];
      // Groups of pins and nets.
      const groups = new Map<string, { nets: string[]; pins: { ref: string; pin: string }[] }>();
      for (const key of parent.keys()) {
        const root = find(key);
        let g = groups.get(root);
        if (!g) {
          g = { nets: [], pins: [] };
          groups.set(root, g);
        }
        if (key.startsWith("n:")) g.nets.push(key.slice(2));
        else {
          const [, ref, pin] = key.split(":");
          g.pins.push({ ref: ref!, pin: pin! });
        }
      }
      const pinNet = new Map<string, string>();
      const outNets: NetlistNet[] = [];
      const usedNames = new Set<string>();
      const sortedGroups = [...groups.entries()].sort((a, b) => order.get(a[0])! - order.get(b[0])!);
      for (const [root, g] of sortedGroups) {
        if (!g.pins.length && !g.nets.length) continue;
        const named = g.nets.map((n) => nets.get(n)!).sort((a, b) => a.order - b.order);
        if (named.length > 1) {
          const where = g.pins[0];
          checks.push({
            id: "erc.pin-two-nets",
            severity: "error",
            message: `Nets ${named.map((n) => n.name).join(" and ")} are joined${where ? ` (through ${where.ref} pin ${where.pin})` : ""}: a pin can be on one net only`,
          });
        }
        if (!g.pins.length) continue;
        let name = named[0]?.name ?? groupName(root);
        if (usedNames.has(name)) name = `${name}_${outNets.length}`;
        usedNames.add(name);
        const power = named.some((n) => n.power);
        const pins = g.pins
          .slice()
          .sort((a, b) => order.get(`p:${a.ref}:${a.pin}`)! - order.get(`p:${b.ref}:${b.pin}`)!);
        if (pins.length === 1 && named.length) {
          outNets.push({ name, power, pins });
          pinNet.set(`${pins[0]!.ref}:${pins[0]!.pin}`, name);
          continue;
        }
        if (pins.length === 1) continue;
        outNets.push({ name, power, pins });
        for (const p of pins) pinNet.set(`${p.ref}:${p.pin}`, name);
      }
      for (const n of outNets) {
        if (n.pins.length === 1) {
          checks.push({
            id: "erc.single-pin-net",
            severity: "warning",
            message: `Net ${n.name} has one pin (${n.pins[0]!.ref} pin ${n.pins[0]!.pin}): connect it to something or remove it`,
          });
        }
      }
      const outParts: NetlistPart[] = parts.map((rec) => ({
        ref: rec.ref,
        footprint: rec.fp.name,
        value: rec.options.value,
        mpn: rec.options.mpn,
        description: rec.options.description ?? rec.fp.description,
        datasheet: rec.options.datasheet,
        dnp: rec.options.dnp ?? (rec.fp.family === "mounting-hole" || rec.fp.family === "test-point"),
        pins: rec.fp.pads
          .filter((p) => !p.npth)
          .map((p) => ({ number: p.number, name: rec.names[p.number], net: pinNet.get(`${rec.ref}:${p.number}`) ?? null })),
      }));
      return { netlist: { parts: outParts, nets: outNets }, checks };
    },
  };
}
