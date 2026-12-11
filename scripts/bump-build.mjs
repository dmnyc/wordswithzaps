import { readFileSync, writeFileSync } from "fs";
import { resolve } from "path";
import { fileURLToPath } from "url";

export function nextBuildVersion(version) {
  const match = version.match(/^(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)(?:\+(\d+))?$/);
  if (!match) {
    throw new Error(`Unsupported version format: "${version}"`);
  }
  const base = match[1];
  const currentBuild = match[2] ? parseInt(match[2], 10) : 0;
  return `${base}+${currentBuild + 1}`;
}

function updateJsonVersion(path, nextVersion) {
  const raw = readFileSync(path, "utf-8");
  const json = JSON.parse(raw);
  json.version = nextVersion;
  if (json.packages && json.packages[""]) {
    json.packages[""].version = nextVersion;
  }
  writeFileSync(path, `${JSON.stringify(json, null, 2)}\n`, "utf-8");
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const pkg = JSON.parse(readFileSync("package.json", "utf-8"));
  const nextVersion = nextBuildVersion(pkg.version);
  updateJsonVersion("package.json", nextVersion);
  updateJsonVersion("package-lock.json", nextVersion);
  console.log(`${pkg.version} -> ${nextVersion}`);
}
