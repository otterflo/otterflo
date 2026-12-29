import { describe, expect, it } from "vitest";
import { COLOR_ICONS } from "@otterflo/ui/lib/color-icons";
import { ICON_COLOR_KEYS, teamIconColor } from "../icon-set";
import { ownTeamLook, teamLook, teamVars, type IconTeam, type TeamLook } from "../team-look";

const COLORS: IconTeam["color"][] = ["indigo", "violet", "magenta", "red", "orange", "saffron"];
/** The API's team icons (apps/api/src/teams/lib/team-icons.ts), without `people`, which goes by the color. */
const ICONS = ["home", "megaphone", "chart", "code", "data", "support", "design", "money", "legal", "briefcase"];

const team = (more: Partial<IconTeam> = {}): IconTeam => ({ icon: "people", color: "indigo", ...more });

/** Every look there is, by what it is for. */
const looks: [what: string, look: TeamLook][] = [
  ...ICONS.map((icon): [string, TeamLook] => [icon, teamLook(team({ icon }))]),
  ...COLORS.map((color): [string, TeamLook] => [`people, ${color}`, teamLook(team({ color }))]),
  ...ICON_COLOR_KEYS.map((color): [string, TeamLook] => [`a picked icon, ${color}`, teamLook(team({ customIcon: `icon:of-rocket:${color}` }))]),
];

const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
const luminance = (hex: string) => {
  const [r, g, b] = channels(hex).map((value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
function contrast(a: string, b: string): number {
  const [lighter, darker] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (lighter! + 0.05) / (darker! + 0.05);
}
const MODES = ["light", "dark"] as const;

describe("a team folder's look", () => {
  it("goes by what the team is", () => {
    expect(Object.fromEntries(ICONS.map((icon) => [icon, teamLook(team({ icon, color: "saffron" })).icon]))).toEqual({
      home: "pebbles",
      megaphone: "marketing",
      chart: "target",
      code: "rocket",
      data: "lighthouse",
      support: "boat",
      design: "shell",
      money: "buildings",
      legal: "columns",
      briefcase: "flag",
    });
    expect(teamLook(team({ icon: "code", color: "red" }))).toEqual(teamLook(team({ icon: "code", color: "violet" })));
  });

  it("is General's for the General folder, whatever its icon", () => {
    for (const icon of ["home", "people", null]) expect(teamLook(team({ icon, isGeneral: true }))).toBe(teamLook(team({ icon: "home" })));
  });

  it("goes by the stored color for any other name, and for an icon this app doesn't know", () => {
    expect(COLORS.map((color) => teamLook(team({ color })).icon)).toEqual(["mountain", "leaf", "globe", "flame", "cup", "trophy"]);
    for (const icon of [null, undefined, "", "submarine", "constructor"]) expect(teamLook(team({ icon, color: "red" })).icon).toBe("flame");
    expect(teamLook(team({ color: "teal" as IconTeam["color"] })).icon).toBe("mountain");
    for (const missing of [null, undefined]) expect(teamLook(missing).icon).toBe("mountain");
  });

  it("gives no two kinds of team the same icon", () => {
    const icons = looks.flatMap(([, { icon }]) => (icon ? [icon] : []));
    expect(icons).toHaveLength(16);
    expect(new Set(icons).size).toBe(16);
  });

  it("leaves a picked icon to the person who picked it, in a box of that icon's color", () => {
    const red = teamLook(team({ icon: "code", customIcon: "icon:of-star:red" }));
    expect(red.icon).toBeNull();
    // The same color, whichever icon and whichever team.
    expect(teamLook(team({ icon: "home", isGeneral: true, customIcon: "icon:leaf:red" }))).toEqual(red);
    expect(red.box).not.toEqual(teamLook(team({ icon: "code" })).box);
  });

  it("keeps the team's own box for an emoji or a picture, which have no color to go by", () => {
    const { box, selected } = teamLook(team({ icon: "code" }));
    for (const customIcon of ["🦦", "upload:5b0c2e77-1111-4a2b-8c3d-0123456789ab"]) {
      expect(teamLook(team({ icon: "code", customIcon }))).toEqual({ icon: null, box, selected });
    }
  });

  it("ignores a value that is no icon, as TeamFolderSquare does", () => {
    expect(teamLook(team({ icon: "code", customIcon: "icon:star:chartreuse" })).icon).toBe("rocket");
    expect(ownTeamLook(team({ icon: "code", customIcon: "🦦" })).icon).toBe("rocket");
  });

  it("gives its colors as CSS variables, for light and for dark", () => {
    expect(teamVars(teamLook(team({ icon: "code" })))).toEqual({
      "--team-box": "light-dark(#EEE9FB, #302D3C)",
      "--team-selected": "light-dark(#DCD3F7, #453F5C)",
    });
  });
});

describe("a team folder's colors", () => {
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
  /** How much stronger the selected row is than the box: farther from white in light, brighter in dark. */
  const step = (look: TeamLook, mode: 0 | 1) => {
    const strength = (hex: string) => sum(channels(hex).map((value) => (mode ? value : 255 - value)));
    return strength(look.selected[mode]) / strength(look.box[mode]);
  };
  // The app's text and quiet text, for light and for dark.
  const TEXT = ["#0E0F12", "#F5F5F5"] as const;
  const QUIET = ["#555E6E", "#B4B4B4"] as const;

  it.each(looks)("%s: text and quiet text read on the box and on a selected row", (_, look) => {
    for (const mode of [0, 1] as const) {
      for (const ground of ["box", "selected"] as const) {
        const color = look[ground][mode];
        expect(contrast(TEXT[mode], color), `text on the ${ground}, ${MODES[mode]}`).toBeGreaterThanOrEqual(7);
        expect(contrast(QUIET[mode], color), `quiet text on the ${ground}, ${MODES[mode]}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it.each(looks)("%s: a selected row is the same step stronger, or as strong as quiet text allows", (_, look) => {
    expect(step(look, 0)).toBeGreaterThan(2);
    expect(step(look, 0)).toBeLessThan(2.3);
    expect(step(look, 1)).toBeLessThan(1.52);
    expect(step(look, 1)).toBeGreaterThan(1.35);
    if (step(look, 1) < 1.45) {
      const full = `#${channels(look.box[1]).map((value) => Math.round(value * 1.5).toString(16).padStart(2, "0")).join("")}`;
      expect(contrast(QUIET[1], full)).toBeLessThan(4.5);
    }
  });

  it("shows each team's icon on its box and on its selected row", () => {
    // A drawing has a strong color, which carries its shape, and pale ones around it.
    const strongest = (look: TeamLook, mode: 0 | 1, ground: string) => Math.max(...COLOR_ICONS[look.icon!].colors.map((pair) => contrast(pair[mode], ground)));
    for (const [what, look] of looks.filter(([, { icon }]) => icon)) {
      for (const mode of [0, 1] as const) {
        for (const ground of [look.box, look.selected]) expect(strongest(look, mode, ground[mode]), `${what}, ${MODES[mode]}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("shows a picked icon on its box", () => {
    const FOREGROUND = "var(--foreground)";
    /** What `teamIconColor` comes to in light and in dark. */
    const ink = (color: string, mode: 0 | 1): string => {
      if (color === FOREGROUND) return TEXT[mode];
      const pair = /^light-dark\(([^,]+), (.+)\)$/.exec(color);
      if (pair) return ink(pair[mode + 1]!, mode);
      const mixed = /^color-mix\(in srgb, (#\w{6}) (\d+)%, white\)$/.exec(color);
      if (!mixed) return color;
      const share = Number(mixed[2]) / 100;
      return `#${channels(mixed[1]!).map((value) => Math.round(value * share + 255 * (1 - share)).toString(16).padStart(2, "0")).join("")}`;
    };
    for (const key of ICON_COLOR_KEYS) {
      const { box } = teamLook(team({ customIcon: `icon:of-rocket:${key}` }));
      for (const mode of [0, 1] as const) expect(contrast(ink(teamIconColor(key), mode), box[mode]), `${key}, ${MODES[mode]}`).toBeGreaterThanOrEqual(3);
    }
  });
});
