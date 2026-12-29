import {
  Award01Icon,
  Bookmark01Icon,
  Book02Icon,
  Briefcase01Icon,
  BulbIcon,
  Calendar03Icon,
  Camera01Icon,
  ChartColumnIcon,
  Comment01Icon,
  DeliveryTruck01Icon,
  FavouriteIcon, // spelling: allow (Hugeicons' name)
  Flag01Icon,
  FlashIcon,
  Folder01Icon,
  Globe02Icon,
  Home01Icon,
  Image01Icon,
  Key01Icon,
  Leaf01Icon,
  Location01Icon,
  LockIcon,
  Mail01Icon,
  Megaphone01Icon,
  MusicNote01Icon,
  Notification01Icon,
  PaintBoardIcon,
  PuzzleIcon,
  Rocket01Icon,
  Shield01Icon,
  SourceCodeIcon,
  StarIcon,
  Tag01Icon,
  Target02Icon,
  UserGroupIcon,
  Video01Icon,
  Wrench01Icon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";

/*
 * The curated icons and the eight icon colors (contracts/icons-and-design-links.md, "The value";
 * Paper board "Icons for anything"). Outline Hugeicons, in the board's order first: star, heart,
 * flag, calendar, chart, mail, camera, pin, bolt, leaf, book, folder.
 */

export const ICONS = {
  star: StarIcon,
  heart: FavouriteIcon, // spelling: allow (Hugeicons' name)
  flag: Flag01Icon,
  calendar: Calendar03Icon,
  chart: ChartColumnIcon,
  mail: Mail01Icon,
  camera: Camera01Icon,
  pin: Location01Icon,
  bolt: FlashIcon,
  leaf: Leaf01Icon,
  book: Book02Icon,
  folder: Folder01Icon,
  rocket: Rocket01Icon,
  target: Target02Icon,
  bulb: BulbIcon,
  chat: Comment01Icon,
  bell: Notification01Icon,
  bookmark: Bookmark01Icon,
  briefcase: Briefcase01Icon,
  code: SourceCodeIcon,
  globe: Globe02Icon,
  home: Home01Icon,
  image: Image01Icon,
  key: Key01Icon,
  lock: LockIcon,
  megaphone: Megaphone01Icon,
  music: MusicNote01Icon,
  palette: PaintBoardIcon,
  people: UserGroupIcon,
  puzzle: PuzzleIcon,
  shield: Shield01Icon,
  tag: Tag01Icon,
  trophy: Award01Icon,
  truck: DeliveryTruck01Icon,
  video: Video01Icon,
  wrench: Wrench01Icon,
} as const satisfies Record<string, IconSvgElement>;

export type IconName = keyof typeof ICONS;
export const ICON_NAMES = Object.keys(ICONS) as IconName[];

/** The eight icon colors, from the board. Navy follows the text color in dark mode. */
export const ICON_COLORS = {
  navy: { label: "Navy", hex: "#0B1B3F" },
  blue: { label: "Blue", hex: "#1559E8" },
  teal: { label: "Teal", hex: "#0F766E" },
  red: { label: "Red", hex: "#E5484D" },
  orange: { label: "Orange", hex: "#F76B15" },
  pink: { label: "Pink", hex: "#E93D82" },
  amber: { label: "Amber", hex: "#D99A1E" },
  gray: { label: "Gray", hex: "#8A93A6" },
} as const;

export type IconColorKey = keyof typeof ICON_COLORS;
export const ICON_COLOR_KEYS = Object.keys(ICON_COLORS) as IconColorKey[];

/** The color to draw an icon in. In dark, navy is the text color, and blue and teal are lighter so that they show on a picked row too. */
export function iconColorCss(color: IconColorKey): string {
  if (color === "navy") return "var(--foreground)";
  const { hex } = ICON_COLORS[color];
  return color === "blue" || color === "teal" ? `light-dark(${hex}, color-mix(in srgb, ${hex} 65%, white))` : hex;
}

// Keep the original swatches and stored keys. Adjust only the ink on the small marks.
const LIGHT_INK: Partial<Record<IconColorKey, string>> = { orange: "#CC5816", amber: "#A87008", gray: "#707A8D" };

export function teamIconColor(key: IconColorKey): string {
  const color = iconColorCss(key);
  return LIGHT_INK[key] ? `light-dark(${LIGHT_INK[key]}, ${color})` : color;
}
