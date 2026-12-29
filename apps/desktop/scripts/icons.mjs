// Draws the app's icon as the pictures browsers and systems want, from its two drawings:
//
//   node apps/desktop/scripts/icons.mjs
//
//   docs/brand/otterflo-icon.svg   the icon
//   apps/web/public/favicon.svg    the same for small sizes: a bigger eye, no smile
//
// Run it after a change to either. It writes the web app's touch icon and the desktop app's icons
// (apps/desktop/src-tauri/icons), but not the menu bar's picture, tray.png, which has one color. It needs
// Google Chrome (CHROME_PATH); playwright-core comes from apps/renderer, which depends on it.
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(new URL("../../renderer/package.json", import.meta.url));
const { chromium } = require("playwright-core");

const root = new URL("../../../", import.meta.url);
const icon = await readFile(new URL("docs/brand/otterflo-icon.svg", root), "utf8");
const small = await readFile(new URL("apps/web/public/favicon.svg", root), "utf8");

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
});
const page = await browser.newPage();

/**
 * `svg` as a PNG of `size` × `size` pixels, with `edge` clear pixels on every side. On a canvas without the
 * graphics card, so that every run gives the same bytes: a screenshot's edges differ now and then.
 */
async function draw(svg, size, edge = 0) {
  const source = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
  const picture = await page.evaluate(async ([source, size, edge]) => {
    const image = new Image();
    image.src = source;
    await image.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: size, height: size });
    canvas.getContext("2d", { willReadFrequently: true }).drawImage(image, edge, edge, size - 2 * edge, size - 2 * edge);
    return canvas.toDataURL("image/png").split(",")[1];
  }, [source, size, edge]);
  return Buffer.from(picture, "base64");
}

/**
 * The icon as a desktop shows it. Its tile leaves a tenth clear on every side, as Apple's grid for icons
 * asks: one that fills the picture is a fifth larger than its neighbors in the Dock.
 */
const onDesktop = (size) => draw(size < 48 ? small : icon, size, Math.floor(size * (100 / 1024)));

/** A Mac icon file: each picture as a PNG behind the four letters that say its size. */
function icns(pictures) {
  const parts = pictures.map(([name, png]) => {
    const head = Buffer.alloc(8);
    head.write(name, "latin1");
    head.writeUInt32BE(8 + png.length, 4);
    return Buffer.concat([head, png]);
  });
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.write("icns", "latin1");
  head.writeUInt32BE(8 + body.length, 4);
  return Buffer.concat([head, body]);
}

/** A Windows icon file: a line for each picture with its size and place, then the PNGs. */
function ico(pictures) {
  const head = Buffer.alloc(6 + 16 * pictures.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(pictures.length, 4);
  let place = head.length;
  pictures.forEach(([size, png], index) => {
    const line = 6 + 16 * index;
    // 0 stands for 256.
    head.writeUInt8(size % 256, line);
    head.writeUInt8(size % 256, line + 1);
    head.writeUInt16LE(1, line + 4);
    head.writeUInt16LE(32, line + 6);
    head.writeUInt32LE(png.length, line + 8);
    head.writeUInt32LE(place, line + 12);
    place += png.length;
  });
  return Buffer.concat([head, ...pictures.map(([, png]) => png)]);
}

async function save(path, bytes) {
  await writeFile(new URL(path, root), bytes);
  console.log(`${fileURLToPath(new URL(path, root))}: ${bytes.length} bytes`);
}

try {
  // A phone's home screen rounds the corners itself, so this one is a full square.
  const square = icon.replace(/ rx="[\d.]+"/, "");
  if (square === icon) throw new Error("otterflo-icon.svg has no rounded tile to square off.");
  await save("apps/web/public/apple-touch-icon.png", await draw(square, 180));

  const at = {};
  for (const size of [16, 24, 32, 48, 64, 128, 256, 512, 1024]) at[size] = await onDesktop(size);
  const icons = "apps/desktop/src-tauri/icons";
  // Also the icon in the tray on Windows and Linux.
  await save(`${icons}/32x32.png`, at[32]);
  await save(`${icons}/128x128.png`, at[128]);
  await save(`${icons}/128x128@2x.png`, at[256]);
  await save(`${icons}/icon.png`, at[512]);
  // Half of them twice: for screens with one pixel to a point, and with two.
  const mac = { icp4: 16, ic11: 32, icp5: 32, ic12: 64, ic07: 128, ic13: 256, ic08: 256, ic14: 512, ic09: 512, ic10: 1024 };
  await save(`${icons}/icon.icns`, icns(Object.entries(mac).map(([name, size]) => [name, at[size]])));
  await save(`${icons}/icon.ico`, ico([16, 24, 32, 48, 64, 256].map((size) => [size, at[size]])));
} finally {
  await browser.close();
}
