// The design assets an artboard's sanitized HTML uses: `src="../assets/<name>"` and
// `url(../assets/<name>)` in styles. Names may hold spaces (contracts/design.md, "Assets"), so the
// URL runs to its closing quote or parenthesis. Framework-free.

const decodeEntities = (text: string) => text.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

function nameOf(url: string): string | null {
  try {
    return decodeURIComponent(url.trim());
  } catch {
    return null;
  }
}

export function assetsUsed(html: string): Set<string> {
  const names = new Set<string>();
  const add = (raw: string) => {
    const name = nameOf(decodeEntities(raw));
    if (name) names.add(name);
  };
  for (const match of html.matchAll(/\ssrc="\.\.\/assets\/([^"]+)"/g)) add(match[1]!);
  const styles = [...html.matchAll(/\sstyle="([^"]*)"/g)].map((match) => decodeEntities(match[1]!));
  for (const style of styles) {
    for (const match of style.matchAll(/url\(\s*(["']?)\.\.\/assets\/(.+?)\1\s*\)/g)) add(match[2]!);
  }
  return names;
}
