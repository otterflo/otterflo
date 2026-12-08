// Which brand kit a new design takes (contracts/design.md, "The brand kit"): the nearest folder
// named `brand` holding tokens.json, from the folder it's made in up to its team folder: a
// project's own kit, else its teamspace's. Framework-free.

/** The kit folders to try for a design made in `folderPath`, nearest first: `<each level>/brand`. */
export function kitCandidates(folderPath: string): string[] {
  const segments = folderPath.split('/').filter(Boolean);
  const out: string[] = [];
  for (let depth = segments.length; depth >= 1; depth--) {
    const level = `/${segments.slice(0, depth).join('/')}`;
    // A brand folder has no brand folder of its own to look in: a design made in /Fernway/brand takes /Fernway/brand.
    if (segments[depth - 1]?.toLowerCase() === 'brand') continue;
    out.push(`${level}/brand`);
  }
  return out;
}
