// Draws the logo's SVG as the picture at the top of every email, public/brand/otterflo-email.png:
//
//   node apps/web/scripts/email-logo.mjs <logo.svg>
//
// Mail apps show no SVG, and in dark mode they turn an email's own white dark but leave its pictures
// as they are. So it is a PNG on white: 334 × 72, shown at half that size. It needs Google Chrome
// (CHROME_PATH); playwright-core comes from apps/renderer, which depends on it.
import { mkdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(new URL("../../renderer/package.json", import.meta.url));
const { chromium } = require("playwright-core");

const [source] = process.argv.slice(2);
if (!source) throw new Error("Name the logo's SVG file.");
const output = fileURLToPath(new URL("../public/brand/otterflo-email.png", import.meta.url));
const size = { width: 334, height: 72 };

const svg = (await readFile(source)).toString("base64");
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
});
try {
  const page = await browser.newPage({ viewport: size });
  await page.setContent(
    `<body style="margin: 0; background: #ffffff"><img src="data:image/svg+xml;base64,${svg}" style="display: block; height: ${size.height}px"></body>`,
  );
  const width = await page.evaluate(async () => {
    const image = document.images[0];
    await image.decode();
    return image.getBoundingClientRect().width;
  });
  if (width > size.width) throw new Error(`The logo is ${width} px wide at that height; there is room for ${size.width}.`);
  await mkdir(dirname(output), { recursive: true });
  await page.screenshot({ path: output });
} finally {
  await browser.close();
}
console.log(`Wrote ${output}`);
