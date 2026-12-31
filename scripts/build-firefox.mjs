import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const EXT_SRC = path.join(REPO_ROOT, 'packages', 'extension');

export function buildFirefoxExtension({ outDir } = {}) {
  const targetDir = outDir
    ? path.resolve(outDir)
    : path.join(REPO_ROOT, 'packages', 'extension-firefox');

  fs.rmSync(targetDir, { recursive: true, force: true });
  fs.mkdirSync(targetDir, { recursive: true });

  fs.cpSync(EXT_SRC, targetDir, {
    recursive: true,
    filter: (src) => !src.endsWith('manifest.firefox.json'),
  });

  const ffManifestPath = path.join(EXT_SRC, 'manifest.firefox.json');
  const ffManifest = JSON.parse(fs.readFileSync(ffManifestPath, 'utf8'));
  fs.writeFileSync(
    path.join(targetDir, 'manifest.json'),
    JSON.stringify(ffManifest, null, 2) + '\n',
    'utf8',
  );

  return { targetDir, manifest: ffManifest };
}

const isMain =
  Boolean(process.argv[1])
  && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const outIdx = process.argv.indexOf('--out');
  const outDir = outIdx >= 0 ? process.argv[outIdx + 1] : undefined;
  const result = buildFirefoxExtension({ outDir });
  console.log(`[let-me-think] Built Firefox MV3 extension -> ${result.targetDir}`);
}
