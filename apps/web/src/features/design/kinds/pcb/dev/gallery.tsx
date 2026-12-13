import { samples } from "@otterflo/pcb";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Tabs, TabsList, TabsTrigger } from "@otterflo/ui/components/tabs";
import { cn } from "@otterflo/ui/lib/utils";
import { useCallback, useMemo, useState } from "react";
import { Caption, ThemePanel, type GalleryTheme } from "@/routes/dev/gallery-kit";
import { pcbKind } from "../kind";
import { PcbView } from "../pcb-view";
import type { KindDesign, KindRunner } from "../../registry";
import { fakeRunner, standInRoute } from "./fake-runner";

/*
 * Development only (`/dev/pcb`): the PCB views on @otterflo/pcb's own samples, built by its
 * runtime in this page (fakeRunner): the starter, the 21-part sensor board before and after
 * routing, its schematic and BOM, beside a chat (500px), a broken circuit, an empty one and the
 * first build. Light and dark. The tabs over each stand in for the file header's view switch.
 */

type Files = Record<string, string>;

function designOf(name: string, files: Files): KindDesign {
  return {
    nodeId: `dev-${name}`,
    path: `/Acme/designs/${name}`,
    name,
    manifest: { version: 1 } as unknown as KindDesign["manifest"],
    files: Object.fromEntries(Object.entries(files).map(([file, text]) => [file, { nodeId: `dev-${name}-${file}`, text, version: 1 }])),
  };
}

function Board({
  name,
  files: initial,
  view: initialView = "board",
  narrow = false,
  width,
  height = 720,
  runner: givenRunner,
  canEdit = true,
}: {
  name: string;
  files: Files;
  view?: string;
  narrow?: boolean;
  width?: number;
  height?: number;
  runner?: KindRunner;
  canEdit?: boolean;
}) {
  const [files, setFiles] = useState(initial);
  const [view, setView] = useState(initialView);
  const runner = useMemo(() => givenRunner ?? fakeRunner(), [givenRunner]);
  const design = useMemo(() => designOf(name, files), [name, files]);
  const write = useCallback(async (file: string, text: string) => {
    await new Promise((r) => setTimeout(r, 30));
    setFiles((f) => ({ ...f, [file]: text }));
  }, []);
  return (
    <div className="flex flex-col gap-2" style={{ width }}>
      <Tabs value={view} onValueChange={(v) => setView(String(v))}>
        <TabsList size="sm">
          {pcbKind.views.map((v) => (
            <TabsTrigger key={v.id} value={v.id}>
              {v.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <ShortcutScope className={cn("flex w-full flex-col overflow-hidden rounded-lg border border-border bg-background")} style={{ height }}>
        <PcbView design={design} view={view} runner={runner} write={write} canEdit={canEdit} narrow={narrow} openView={() => undefined} />
      </ShortcutScope>
    </div>
  );
}

const routedSensor = (() => {
  const files = { ...samples.sensor.files };
  try {
    files["layout.json"] = standInRoute(files).text;
  } catch {
    // Leave it unrouted if the sample doesn't build.
  }
  return files;
})();

const EMPTY: Files = {
  "design.json": samples.blinker.files["design.json"]!,
  "circuit.js": "// No parts yet.\nexport default function circuit({ pcb }) {\n}\n",
  "layout.json": samples.blinker.files["layout.json"]!,
};

function Section({ id, number, title, note, children }: { id: string; number: string; title: string; note?: string; children: React.ReactNode }) {
  return (
    <section id={id} data-shot={id} className="flex scroll-mt-16 flex-col gap-3">
      <h2 className="flex items-baseline gap-2 px-1 text-md font-semibold tracking-[-0.01em]">
        <span className="text-xs font-normal text-muted-foreground">{number}</span>
        {title}
      </h2>
      {note ? <p className="-mt-2 px-1 text-xs text-muted-foreground">{note}</p> : null}
      {children}
    </section>
  );
}

function Themed({ theme, children, shot }: { theme: GalleryTheme; children: React.ReactNode; shot: string }) {
  return (
    <div data-shot={shot}>
      <ThemePanel theme={theme}>{children}</ThemePanel>
    </div>
  );
}

export function PcbGallery() {
  const never = useMemo(() => fakeRunner({ never: true }), []);
  return (
    <div className="min-h-svh bg-muted/40 px-8 py-8">
      <div className="mx-auto flex max-w-[1360px] flex-col gap-12">
        <h1 className="text-lg font-semibold">Circuit boards in Design: Board, Schematic and BOM</h1>
        <Section id="starter" number="01" title="The starter: a 555 blinker, placed, not routed" note="Drag a part, R turns it, F flips it; Route all routes it (Undo in its notice).">
          <Themed theme="light" shot="starter-light">
            <Board name="Blinker" files={samples.blinker.files} />
          </Themed>
          <Themed theme="dark" shot="starter-dark">
            <Board name="Blinker" files={samples.blinker.files} />
          </Themed>
        </Section>
        <Section id="sensor" number="02" title="A 21-part sensor board, before and after routing" note="Routed here by the gallery's stand-in (an L per connection, top across and bottom up and down) until the autorouter is wired: its checks list the shorts it leaves.">
          <Themed theme="light" shot="sensor-before">
            <Board name="Sensor board" files={samples.sensor.files} />
          </Themed>
          <Themed theme="dark" shot="sensor-after">
            <Board name="Sensor board" files={routedSensor} />
          </Themed>
        </Section>
        <Section id="schematic" number="03" title="Its schematic, generated from the netlist">
          <Themed theme="light" shot="schematic-light">
            <Board name="Sensor board" files={samples.sensor.files} view="schematic" />
          </Themed>
          <Themed theme="dark" shot="schematic-dark">
            <Board name="Sensor board" files={samples.blinker.files} view="schematic" height={560} />
          </Themed>
        </Section>
        <Section id="bom" number="04" title="Its bill of materials">
          <Themed theme="light" shot="bom-light">
            <Board name="Sensor board" files={samples.sensor.files} view="bom" height={560} />
          </Themed>
          <Themed theme="dark" shot="bom-dark">
            <Board name="Sensor board" files={samples.sensor.files} view="bom" height={560} />
          </Themed>
        </Section>
        <Section id="narrow" number="05" title="Beside a chat (500px): the panels fold behind buttons">
          <div className="grid grid-cols-2 gap-4">
            <Themed theme="light" shot="narrow-light">
              <Board name="Sensor board" files={samples.sensor.files} narrow width={500} />
            </Themed>
            <Themed theme="dark" shot="narrow-dark">
              <Board name="Sensor board" files={routedSensor} narrow width={500} />
            </Themed>
          </div>
        </Section>
        <Section id="states" number="06" title="A broken circuit, an empty one, the first build, read only">
          <div className="grid grid-cols-2 gap-4">
            <Themed theme="light" shot="broken">
              <Caption className="mb-2">Broken: line 7 asks R1 for a pin it doesn't have</Caption>
              <Board name="Broken" files={samples.broken.files} height={360} />
            </Themed>
            <Themed theme="dark" shot="broken-dark">
              <Caption className="mb-2">Broken, dark</Caption>
              <Board name="Broken" files={samples.broken.files} height={360} />
            </Themed>
            <Themed theme="light" shot="empty">
              <Caption className="mb-2">No parts yet</Caption>
              <Board name="Empty" files={EMPTY} height={300} />
            </Themed>
            <Themed theme="light" shot="loading">
              <Caption className="mb-2">The first build</Caption>
              <Board name="Loading" files={samples.blinker.files} height={300} runner={never} />
            </Themed>
          </div>
          <Themed theme="light" shot="read-only">
            <Caption className="mb-2">Read only: no Route tool, no Route all, the fields locked</Caption>
            <Board name="Sensor board" files={routedSensor} canEdit={false} height={560} />
          </Themed>
        </Section>
      </div>
    </div>
  );
}
