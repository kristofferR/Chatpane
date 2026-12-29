// Collect per-target Tauri updater signatures during parallel release builds
// and assemble latest-v2.json once against the live draft release assets.
//
// Usage:
//   bun scripts/release/updater-json.ts collect \
//     --target <rust-triple> --version <X.Y.Z> (--bundle-dir <dir> | --sig <file>) [--asset-file <file>] --out <file>
//   bun scripts/release/updater-json.ts assemble \
//     --version <X.Y.Z> (--notes-env <VAR> | --notes-file <file>) --repo <owner/repo> \
//     --fragments-dir <dir> --assets-file <file> --out <file>

import { closeSync, openSync, readdirSync, readFileSync, readSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type ReleaseTarget =
  | "aarch64-apple-darwin"
  | "x86_64-apple-darwin"
  | "x86_64-unknown-linux-gnu"
  | "aarch64-unknown-linux-gnu"
  | "x86_64-pc-windows-msvc"
  | "aarch64-pc-windows-msvc";

export const EXPECTED_PLATFORMS = [
  "darwin-aarch64",
  "darwin-aarch64-app",
  "darwin-x86_64",
  "darwin-x86_64-app",
  "linux-x86_64",
  "linux-x86_64-appimage",
  "linux-x86_64-deb",
  "linux-x86_64-rpm",
  "linux-aarch64",
  "linux-aarch64-appimage",
  "linux-aarch64-deb",
  "linux-aarch64-rpm",
  "windows-x86_64",
  "windows-x86_64-nsis",
  "windows-aarch64",
  "windows-aarch64-nsis",
] as const;

export type PlatformKey = (typeof EXPECTED_PLATFORMS)[number];

export interface FragmentEntry {
  asset: string;
  sha256: string;
  signature: string;
}

export type UpdaterFragment = Record<string, FragmentEntry>;

export interface ReleaseAsset {
  id: number;
  name: string;
  digest?: string | null;
}

export interface UpdaterManifest {
  version: string;
  notes: string;
  pub_date: string;
  platforms: Record<string, { url: string; signature: string }>;
}

interface BundleSpec {
  subdir: string;
  sigSuffix: string;
  assetName: (version: string) => string;
  platforms: readonly PlatformKey[];
}

const TARGET_BUNDLES: Record<
  Exclude<ReleaseTarget, "aarch64-apple-darwin" | "x86_64-apple-darwin">,
  readonly BundleSpec[]
> = {
  "x86_64-unknown-linux-gnu": [
    {
      subdir: "appimage",
      sigSuffix: ".AppImage.sig",
      assetName: (v) => `Chatpane_${v}_lin_x64.AppImage`,
      platforms: ["linux-x86_64", "linux-x86_64-appimage"],
    },
    {
      subdir: "deb",
      sigSuffix: ".deb.sig",
      assetName: (v) => `Chatpane_${v}_lin_x64.deb`,
      platforms: ["linux-x86_64-deb"],
    },
    {
      subdir: "rpm",
      sigSuffix: ".rpm.sig",
      assetName: (v) => `Chatpane_${v}_lin_x64.rpm`,
      platforms: ["linux-x86_64-rpm"],
    },
  ],
  "aarch64-unknown-linux-gnu": [
    {
      subdir: "appimage",
      sigSuffix: ".AppImage.sig",
      assetName: (v) => `Chatpane_${v}_lin_arm.AppImage`,
      platforms: ["linux-aarch64", "linux-aarch64-appimage"],
    },
    {
      subdir: "deb",
      sigSuffix: ".deb.sig",
      assetName: (v) => `Chatpane_${v}_lin_arm.deb`,
      platforms: ["linux-aarch64-deb"],
    },
    {
      subdir: "rpm",
      sigSuffix: ".rpm.sig",
      assetName: (v) => `Chatpane_${v}_lin_arm.rpm`,
      platforms: ["linux-aarch64-rpm"],
    },
  ],
  "x86_64-pc-windows-msvc": [
    {
      subdir: "nsis",
      sigSuffix: ".exe.sig",
      assetName: (v) => `Chatpane_${v}_win_x64_setup.exe`,
      platforms: ["windows-x86_64", "windows-x86_64-nsis"],
    },
  ],
  "aarch64-pc-windows-msvc": [
    {
      subdir: "nsis",
      sigSuffix: ".exe.sig",
      assetName: (v) => `Chatpane_${v}_win_arm_setup.exe`,
      platforms: ["windows-aarch64", "windows-aarch64-nsis"],
    },
  ],
};

const MACOS_TARGETS: Record<
  "aarch64-apple-darwin" | "x86_64-apple-darwin",
  { assetName: (version: string) => string; platforms: readonly PlatformKey[] }
> = {
  "aarch64-apple-darwin": {
    assetName: (v) => `Chatpane_${v}_mac_arm.dmg`,
    platforms: ["darwin-aarch64", "darwin-aarch64-app"],
  },
  "x86_64-apple-darwin": {
    assetName: (v) => `Chatpane_${v}_mac_intel.dmg`,
    platforms: ["darwin-x86_64", "darwin-x86_64-app"],
  },
};

const SHA256_RE = /^[0-9a-f]{64}$/;

function assertSemver(version: string): void {
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error(`Expected a three-part version (X.Y.Z); got "${version}".`);
  }
}

function readSignature(filePath: string): string {
  const signature = readFileSync(filePath, "utf8").trim();
  if (!signature) {
    throw new Error(`Signature file ${filePath} is empty.`);
  }
  return signature;
}

/** Stream SHA-256 of a release binary in bounded memory. */
export function sha256File(filePath: string): string {
  const hasher = new Bun.CryptoHasher("sha256");
  const buffer = new Uint8Array(4 * 1024 * 1024);
  const fd = openSync(filePath, "r");
  try {
    let bytesRead: number;
    while ((bytesRead = readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      hasher.update(buffer.subarray(0, bytesRead));
    }
  } finally {
    closeSync(fd);
  }
  return hasher.digest("hex");
}

function binaryForSignature(sigPath: string, explicitAssetFile?: string): string {
  if (explicitAssetFile) return explicitAssetFile;
  if (!sigPath.endsWith(".sig")) {
    throw new Error(
      `Cannot infer signed binary path from "${sigPath}" (expected .sig suffix or --asset-file).`,
    );
  }
  return sigPath.slice(0, -".sig".length);
}

function findSingleFile(dir: string, suffix: string): string {
  const matches = readdirSync(dir)
    .filter((name) => name.endsWith(suffix))
    .sort();
  if (matches.length !== 1) {
    throw new Error(
      `Expected exactly 1 *${suffix} file in ${dir}; found ${matches.length}${matches.length ? ` (${matches.join(", ")})` : ""}.`,
    );
  }
  return join(dir, matches[0]!);
}

export function isReleaseTarget(value: string): value is ReleaseTarget {
  return value in TARGET_BUNDLES || value in MACOS_TARGETS;
}

/** Collect updater platform entries (including signed binary SHA-256) for one release build target. */
export function collectTargetFragment(options: {
  target: ReleaseTarget;
  version: string;
  bundleDir?: string;
  sigFile?: string;
  assetFile?: string;
}): UpdaterFragment {
  const { target, version, bundleDir, sigFile, assetFile } = options;
  assertSemver(version);

  const fragment: UpdaterFragment = {};

  if (target === "aarch64-apple-darwin" || target === "x86_64-apple-darwin") {
    if (!sigFile) {
      throw new Error(`Target ${target} requires --sig <path-to-dmg.sig>.`);
    }
    const spec = MACOS_TARGETS[target];
    const binaryPath = binaryForSignature(sigFile, assetFile);
    const entry: FragmentEntry = {
      asset: spec.assetName(version),
      sha256: sha256File(binaryPath),
      signature: readSignature(sigFile),
    };
    for (const platform of spec.platforms) {
      fragment[platform] = entry;
    }
    return fragment;
  }

  if (!bundleDir) {
    throw new Error(`Target ${target} requires --bundle-dir <path>.`);
  }
  for (const spec of TARGET_BUNDLES[target]) {
    const sigPath = findSingleFile(join(bundleDir, spec.subdir), spec.sigSuffix);
    const binaryPath = binaryForSignature(sigPath);
    const entry: FragmentEntry = {
      asset: spec.assetName(version),
      sha256: sha256File(binaryPath),
      signature: readSignature(sigPath),
    };
    for (const platform of spec.platforms) {
      fragment[platform] = entry;
    }
  }
  return fragment;
}

/** Merge target fragments and verify each asset's id and SHA-256 digest against the GitHub release. */
export function assembleUpdaterJson(options: {
  version: string;
  notes: string;
  repo: string;
  pubDate?: string;
  apiBaseUrl?: string;
  fragments: UpdaterFragment[];
  assets: ReleaseAsset[];
}): UpdaterManifest {
  const { version, notes, repo, fragments, assets } = options;
  assertSemver(version);
  if (!/^[^/\s]+\/[^/\s]+$/.test(repo)) {
    throw new Error(`Expected owner/repo; got "${repo}".`);
  }

  const apiBase = (options.apiBaseUrl ?? "https://api.github.com").replace(/\/+$/, "");
  const merged: UpdaterFragment = {};
  for (const fragment of fragments) {
    for (const [platform, entry] of Object.entries(fragment)) {
      if (platform in merged) {
        throw new Error(`Duplicate updater entry for platform "${platform}".`);
      }
      if (
        !entry ||
        typeof entry.asset !== "string" ||
        typeof entry.sha256 !== "string" ||
        typeof entry.signature !== "string"
      ) {
        throw new Error(`Invalid updater fragment entry for platform "${platform}".`);
      }
      const sha256 = entry.sha256.trim().toLowerCase();
      const signature = entry.signature.trim();
      if (!entry.asset || !signature) {
        throw new Error(`Empty asset or signature for platform "${platform}".`);
      }
      if (!SHA256_RE.test(sha256)) {
        throw new Error(
          `Invalid sha256 "${entry.sha256}" for platform "${platform}" (expected 64 lowercase hex chars).`,
        );
      }
      merged[platform] = { asset: entry.asset, sha256, signature };
    }
  }

  const expectedSet = new Set<string>(EXPECTED_PLATFORMS);
  const unexpected = Object.keys(merged)
    .filter((key) => !expectedSet.has(key))
    .sort();
  if (unexpected.length > 0) {
    throw new Error(`Unexpected updater platforms: ${unexpected.join(", ")}.`);
  }

  const missing = EXPECTED_PLATFORMS.filter((key) => !(key in merged));
  if (missing.length > 0) {
    throw new Error(`Missing updater platforms: ${missing.join(", ")}.`);
  }

  const assetsByName = new Map<string, ReleaseAsset>();
  for (const asset of assets) {
    if (typeof asset.id !== "number" || !Number.isInteger(asset.id) || asset.id <= 0) {
      throw new Error(`Invalid release asset id for "${asset.name}".`);
    }
    if (assetsByName.has(asset.name)) {
      throw new Error(`Duplicate GitHub release asset "${asset.name}".`);
    }
    assetsByName.set(asset.name, asset);
  }

  const platforms: Record<string, { url: string; signature: string }> = {};
  for (const platform of EXPECTED_PLATFORMS) {
    const entry = merged[platform]!;
    const asset = assetsByName.get(entry.asset);
    if (!asset) {
      throw new Error(
        `Release asset "${entry.asset}" for platform "${platform}" was not found on the GitHub release.`,
      );
    }
    const expectedDigest = `sha256:${entry.sha256}`;
    const actualDigest = typeof asset.digest === "string" ? asset.digest.trim().toLowerCase() : "";
    if (actualDigest !== expectedDigest) {
      throw new Error(
        `Digest mismatch for "${entry.asset}" (${platform}): fragment signed ${expectedDigest}, GitHub release asset has "${asset.digest ?? "none"}".`,
      );
    }
    platforms[platform] = {
      url: `${apiBase}/repos/${repo}/releases/assets/${asset.id}`,
      signature: entry.signature,
    };
  }

  return {
    version,
    notes,
    pub_date: options.pubDate ?? new Date().toISOString(),
    platforms,
  };
}

function parseFlags(args: string[]): Map<string, string> {
  const flags = new Map<string, string>();
  for (let i = 0; i < args.length; i++) {
    const key = args[i]!;
    if (!key.startsWith("--")) {
      throw new Error(`Unexpected positional argument "${key}".`);
    }
    const value = args[i + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`Flag ${key} requires a value.`);
    }
    flags.set(key.slice(2), value);
    i++;
  }
  return flags;
}

function requireFlag(flags: Map<string, string>, name: string): string {
  const value = flags.get(name);
  if (!value) {
    throw new Error(`Missing required flag --${name}.`);
  }
  return value;
}

if (import.meta.main) {
  const [command, ...rest] = process.argv.slice(2);
  const flags = parseFlags(rest);

  if (command === "collect") {
    const rawTarget = requireFlag(flags, "target");
    if (!isReleaseTarget(rawTarget)) {
      throw new Error(`Unsupported release target "${rawTarget}".`);
    }
    const fragment = collectTargetFragment({
      target: rawTarget,
      version: requireFlag(flags, "version"),
      bundleDir: flags.get("bundle-dir"),
      sigFile: flags.get("sig"),
      assetFile: flags.get("asset-file"),
    });
    const out = requireFlag(flags, "out");
    writeFileSync(out, `${JSON.stringify(fragment, null, 2)}\n`);
    console.log(
      `Wrote ${Object.keys(fragment).length} updater entries for ${rawTarget} to ${out}.`,
    );
  } else if (command === "assemble") {
    const version = requireFlag(flags, "version");
    const repo = requireFlag(flags, "repo");
    const fragmentsDir = requireFlag(flags, "fragments-dir");
    const assetsFile = requireFlag(flags, "assets-file");
    const out = requireFlag(flags, "out");

    const notesEnv = flags.get("notes-env");
    const notesFile = flags.get("notes-file");
    let notes: string;
    if (notesEnv) {
      const envValue = process.env[notesEnv];
      if (envValue === undefined) {
        throw new Error(`Environment variable ${notesEnv} is not set.`);
      }
      notes = envValue;
    } else if (notesFile) {
      notes = readFileSync(notesFile, "utf8");
    } else {
      throw new Error("Provide either --notes-env or --notes-file.");
    }

    const fragmentFiles = readdirSync(fragmentsDir)
      .filter((name) => name.endsWith(".json"))
      .sort();
    if (fragmentFiles.length === 0) {
      throw new Error(`No fragment JSON files found in ${fragmentsDir}.`);
    }
    const fragments = fragmentFiles.map(
      (name) => JSON.parse(readFileSync(join(fragmentsDir, name), "utf8")) as UpdaterFragment,
    );
    const assets = JSON.parse(readFileSync(assetsFile, "utf8")) as ReleaseAsset[];
    const manifest = assembleUpdaterJson({
      version,
      notes,
      repo,
      apiBaseUrl: process.env.GITHUB_API_URL || undefined,
      fragments,
      assets,
    });
    writeFileSync(out, `${JSON.stringify(manifest, null, 2)}\n`);
    console.log(
      `Assembled ${out} for v${version} with ${Object.keys(manifest.platforms).length} platform entries.`,
    );
  } else {
    throw new Error("Usage: bun scripts/release/updater-json.ts <collect|assemble> ...");
  }
}
