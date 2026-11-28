// A streaming XML reader for Office parts, on htmlparser2 in XML mode: it decodes the five XML
// entities and numeric references only, and never reads a DTD, so a file can't expand entities
// of its own (billion laughs). Elements are matched by their qualified names (`w:p`, `a:t`), as
// every Office writer prefixes them. Framework-free.
import { Parser } from 'htmlparser2';

export interface XmlHandlers {
  open?(name: string, attrs: Record<string, string>): void;
  close?(name: string): void;
  text?(text: string): void;
}

export function walkXml(xml: string, handlers: XmlHandlers): void {
  const parser = new Parser(
    {
      onopentag: (name, attrs) => handlers.open?.(name, attrs),
      onclosetag: (name) => handlers.close?.(name),
      ontext: (text) => handlers.text?.(text),
    },
    { xmlMode: true, decodeEntities: true, recognizeSelfClosing: true },
  );
  parser.write(xml);
  parser.end();
}

/** An attribute by its qualified name, or by its local name under any prefix (`r:id`, `w:val`). */
export function attr(attrs: Record<string, string>, name: string): string | undefined {
  if (attrs[name] !== undefined) return attrs[name];
  const local = name.includes(':') ? name.slice(name.indexOf(':') + 1) : name;
  for (const [key, value] of Object.entries(attrs)) {
    if (key === local || key.endsWith(`:${local}`)) return value;
  }
  return undefined;
}

/** Id → target of a `.rels` part. */
export function readRels(xml: string | null): Map<string, { target: string; type: string; external: boolean }> {
  const rels = new Map<string, { target: string; type: string; external: boolean }>();
  if (!xml) return rels;
  walkXml(xml, {
    open(name, attrs) {
      if (name !== 'Relationship' || !attrs.Id || !attrs.Target) return;
      rels.set(attrs.Id, { target: attrs.Target, type: attrs.Type ?? '', external: attrs.TargetMode === 'External' });
    },
  });
  return rels;
}
