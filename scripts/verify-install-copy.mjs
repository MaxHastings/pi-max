import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..");

async function main() {
  const [readme, previewScript, siteMetadata, websitePage] = await Promise.all([
    readFile(path.join(repoRoot, "README.md"), "utf8"),
    readFile(path.join(repoRoot, "apps", "desktop", "scripts", "package-preview.sh"), "utf8"),
    readFile(path.join(repoRoot, "apps", "website", "app", "site.ts"), "utf8"),
    readFile(path.join(repoRoot, "apps", "website", "app", "page.tsx"), "utf8"),
  ]);

  const version = previewScript.match(
    /-c\.extraMetadata\.version=(\d+\.\d+\.\d+-preview\.\d+)\s/,
  )?.[1];
  assert.ok(version, "Missing Pi-Max preview version");
  const releases = "https://github.com/MaxHastings/pi-max/releases";
  const tag = `pi-max-v${version}`;
  const dmg = `${releases}/download/${tag}/Pi-Max-${version}-arm64.dmg`;
  assert.ok(readme.includes(`[Download the Apple Silicon Mac preview (.dmg)](${dmg})`));
  assert.ok(readme.includes(`[Release notes and SHA-256](${releases}/tag/${tag})`));
  assert.match(readme, /ad-hoc signed, without an Apple Developer ID signature or notarization/);
  assert.doesNotMatch(readme, /brew (install|upgrade) --cask pi-gui/);

  // The website distributes upstream pi-gui separately.
  assert.match(
    siteMetadata,
    /Install it from GitHub Releases on macOS, Linux and Windows, or Homebrew on macOS/,
  );
  assert.match(siteMetadata, /brew install --cask minghinmatthewlam\/tap\/pi-gui/);
  assert.doesNotMatch(siteMetadata, /source-install today/);

  assert.match(websitePage, /BREW_INSTALL/);
  assert.match(websitePage, /brew upgrade --cask pi-gui/);
  assert.match(websitePage, /Building from source is for contributors/);
  assert.doesNotMatch(websitePage, /Run the beta from source/);

  process.stdout.write("Pi-Max preview links and upstream website install copy verified.\n");
}

main().catch((error) => {
  console.error(error instanceof Error ? (error.stack ?? error.message) : error);
  process.exitCode = 1;
});
