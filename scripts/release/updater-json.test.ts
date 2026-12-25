import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  assembleUpdaterJson,
  collectTargetFragment,
  EXPECTED_PLATFORMS,
  type ReleaseAsset,
  sha256File,
  type UpdaterFragment,
} from "./updater-json";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("collectTargetFragment", () => {
  test("collects all Linux bundle signatures and binary digests for x86_64 and aarch64", () => {
    const dir = makeTempDir("chatpane-updater-lin-");
    mkdirSync(join(dir, "appimage"));
    mkdirSync(join(dir, "deb"));
    mkdirSync(join(dir, "rpm"));
    const appImage = join(dir, "appimage", "Chatpane_3.6.0_amd64.AppImage");
    const deb = join(dir, "deb", "Chatpane_3.6.0_amd64.deb");
    const rpm = join(dir, "rpm", "Chatpane-3.6.0-1.x86_64.rpm");
    writeFileSync(appImage, "appimage-bytes");
    writeFileSync(`${appImage}.sig`, "sig-appimage\n");
    writeFileSync(deb, "deb-bytes");
    writeFileSync(`${deb}.sig`, "sig-deb\n");
    writeFileSync(rpm, "rpm-bytes");
    writeFileSync(`${rpm}.sig`, "sig-rpm\n");

    const x64 = collectTargetFragment({
      target: "x86_64-unknown-linux-gnu",
      version: "3.6.0",
      bundleDir: dir,
    });

    expect(x64).toEqual({
      "linux-x86_64": {
        asset: "Chatpane_3.6.0_lin_x64.AppImage",
        sha256: sha256File(appImage),
        signature: "sig-appimage",
      },
      "linux-x86_64-appimage": {
        asset: "Chatpane_3.6.0_lin_x64.AppImage",
        sha256: sha256File(appImage),
        signature: "sig-appimage",
      },
      "linux-x86_64-deb": {
        asset: "Chatpane_3.6.0_lin_x64.deb",
        sha256: sha256File(deb),
        signature: "sig-deb",
      },
      "linux-x86_64-rpm": {
        asset: "Chatpane_3.6.0_lin_x64.rpm",
        sha256: sha256File(rpm),
        signature: "sig-rpm",
      },
    });

    const arm = collectTargetFragment({
      target: "aarch64-unknown-linux-gnu",
      version: "3.6.0",
      bundleDir: dir,
    });

    expect(arm["linux-aarch64"]?.asset).toBe("Chatpane_3.6.0_lin_arm.AppImage");
    expect(arm["linux-aarch64-deb"]?.asset).toBe("Chatpane_3.6.0_lin_arm.deb");
    expect(arm["linux-aarch64-rpm"]?.asset).toBe("Chatpane_3.6.0_lin_arm.rpm");
  });

  test("collects Windows NSIS and macOS DMG signatures and binary digests", () => {
    const dir = makeTempDir("chatpane-updater-win-mac-");
    mkdirSync(join(dir, "nsis"));
    const nsis = join(dir, "nsis", "Chatpane_3.6.0_x64-setup.exe");
    writeFileSync(nsis, "nsis-bytes");
    writeFileSync(`${nsis}.sig`, "sig-nsis\n");
    const macDmg = join(dir, "Chatpane_3.6.0_mac_arm.dmg");
    writeFileSync(macDmg, "dmg-bytes");
    writeFileSync(`${macDmg}.sig`, "sig-mac-arm\n");

    const win = collectTargetFragment({
      target: "x86_64-pc-windows-msvc",
      version: "3.6.0",
      bundleDir: dir,
    });
    expect(win).toEqual({
      "windows-x86_64": {
        asset: "Chatpane_3.6.0_win_x64_setup.exe",
        sha256: sha256File(nsis),
        signature: "sig-nsis",
      },
      "windows-x86_64-nsis": {
        asset: "Chatpane_3.6.0_win_x64_setup.exe",
        sha256: sha256File(nsis),
        signature: "sig-nsis",
      },
    });

    const mac = collectTargetFragment({
      target: "aarch64-apple-darwin",
      version: "3.6.0",
      sigFile: `${macDmg}.sig`,
    });
    expect(mac).toEqual({
      "darwin-aarch64": {
        asset: "Chatpane_3.6.0_mac_arm.dmg",
        sha256: sha256File(macDmg),
        signature: "sig-mac-arm",
      },
      "darwin-aarch64-app": {
        asset: "Chatpane_3.6.0_mac_arm.dmg",
        sha256: sha256File(macDmg),
        signature: "sig-mac-arm",
      },
    });
  });

  test("rejects missing or duplicate signature files", () => {
    const dir = makeTempDir("chatpane-updater-dup-");
    mkdirSync(join(dir, "nsis"));
    expect(() =>
      collectTargetFragment({
        target: "x86_64-pc-windows-msvc",
        version: "3.6.0",
        bundleDir: dir,
      }),
    ).toThrow(/Expected exactly 1 \*\.exe\.sig/);

    writeFileSync(join(dir, "nsis", "a.exe.sig"), "sig-a");
    writeFileSync(join(dir, "nsis", "b.exe.sig"), "sig-b");
    expect(() =>
      collectTargetFragment({
        target: "x86_64-pc-windows-msvc",
        version: "3.6.0",
        bundleDir: dir,
      }),
    ).toThrow(/found 2/);
  });
});

describe("assembleUpdaterJson", () => {
  const h = (digit: string) => digit.repeat(64);

  function fullFixture(): { fragments: UpdaterFragment[]; assets: ReleaseAsset[] } {
    const fragments: UpdaterFragment[] = [
      {
        "darwin-aarch64": {
          asset: "Chatpane_3.6.0_mac_arm.dmg",
          sha256: h("1"),
          signature: "sig-mac-arm",
        },
        "darwin-aarch64-app": {
          asset: "Chatpane_3.6.0_mac_arm.dmg",
          sha256: h("1"),
          signature: "sig-mac-arm",
        },
      },
      {
        "darwin-x86_64": {
          asset: "Chatpane_3.6.0_mac_intel.dmg",
          sha256: h("2"),
          signature: "sig-mac-intel",
        },
        "darwin-x86_64-app": {
          asset: "Chatpane_3.6.0_mac_intel.dmg",
          sha256: h("2"),
          signature: "sig-mac-intel",
        },
      },
      {
        "linux-x86_64": {
          asset: "Chatpane_3.6.0_lin_x64.AppImage",
          sha256: h("3"),
          signature: "sig-lx64-app",
        },
        "linux-x86_64-appimage": {
          asset: "Chatpane_3.6.0_lin_x64.AppImage",
          sha256: h("3"),
          signature: "sig-lx64-app",
        },
        "linux-x86_64-deb": {
          asset: "Chatpane_3.6.0_lin_x64.deb",
          sha256: h("4"),
          signature: "sig-lx64-deb",
        },
        "linux-x86_64-rpm": {
          asset: "Chatpane_3.6.0_lin_x64.rpm",
          sha256: h("5"),
          signature: "sig-lx64-rpm",
        },
      },
      {
        "linux-aarch64": {
          asset: "Chatpane_3.6.0_lin_arm.AppImage",
          sha256: h("6"),
          signature: "sig-larm-app",
        },
        "linux-aarch64-appimage": {
          asset: "Chatpane_3.6.0_lin_arm.AppImage",
          sha256: h("6"),
          signature: "sig-larm-app",
        },
        "linux-aarch64-deb": {
          asset: "Chatpane_3.6.0_lin_arm.deb",
          sha256: h("7"),
          signature: "sig-larm-deb",
        },
        "linux-aarch64-rpm": {
          asset: "Chatpane_3.6.0_lin_arm.rpm",
          sha256: h("8"),
          signature: "sig-larm-rpm",
        },
      },
      {
        "windows-x86_64": {
          asset: "Chatpane_3.6.0_win_x64_setup.exe",
          sha256: h("9"),
          signature: "sig-wx64",
        },
        "windows-x86_64-nsis": {
          asset: "Chatpane_3.6.0_win_x64_setup.exe",
          sha256: h("9"),
          signature: "sig-wx64",
        },
      },
      {
        "windows-aarch64": {
          asset: "Chatpane_3.6.0_win_arm_setup.exe",
          sha256: h("a"),
          signature: "sig-warm",
        },
        "windows-aarch64-nsis": {
          asset: "Chatpane_3.6.0_win_arm_setup.exe",
          sha256: h("a"),
          signature: "sig-warm",
        },
      },
    ];
    const assets: ReleaseAsset[] = [
      { id: 101, name: "Chatpane_3.6.0_mac_arm.dmg", digest: `sha256:${h("1")}` },
      { id: 102, name: "Chatpane_3.6.0_mac_intel.dmg", digest: `sha256:${h("2")}` },
      { id: 103, name: "Chatpane_3.6.0_lin_x64.AppImage", digest: `sha256:${h("3")}` },
      { id: 104, name: "Chatpane_3.6.0_lin_x64.deb", digest: `sha256:${h("4")}` },
      { id: 105, name: "Chatpane_3.6.0_lin_x64.rpm", digest: `sha256:${h("5")}` },
      { id: 106, name: "Chatpane_3.6.0_lin_arm.AppImage", digest: `sha256:${h("6")}` },
      { id: 107, name: "Chatpane_3.6.0_lin_arm.deb", digest: `sha256:${h("7")}` },
      { id: 108, name: "Chatpane_3.6.0_lin_arm.rpm", digest: `sha256:${h("8")}` },
      { id: 109, name: "Chatpane_3.6.0_win_x64_setup.exe", digest: `sha256:${h("9")}` },
      { id: 110, name: "Chatpane_3.6.0_win_arm_setup.exe", digest: `sha256:${h("a")}` },
      { id: 111, name: "Chatpane_3.6.0_win_x64_portable.zip", digest: `sha256:${h("b")}` },
    ];
    return { fragments, assets };
  }

  test("assembles all 16 platform entries with GitHub API asset URLs", () => {
    const { fragments, assets } = fullFixture();
    const manifest = assembleUpdaterJson({
      version: "3.6.0",
      notes: "## What's New\n- Faster releases",
      repo: "kristofferR/Chatpane",
      pubDate: "2026-12-25T12:00:00.000Z",
      fragments,
      assets,
    });

    expect(manifest.version).toBe("3.6.0");
    expect(manifest.notes).toBe("## What's New\n- Faster releases");
    expect(manifest.pub_date).toBe("2026-12-25T12:00:00.000Z");
    expect(Object.keys(manifest.platforms)).toEqual([...EXPECTED_PLATFORMS]);
    expect(manifest.platforms["darwin-aarch64"]).toEqual({
      url: "https://api.github.com/repos/kristofferR/Chatpane/releases/assets/101",
      signature: "sig-mac-arm",
    });
    expect(manifest.platforms["windows-aarch64-nsis"]).toEqual({
      url: "https://api.github.com/repos/kristofferR/Chatpane/releases/assets/110",
      signature: "sig-warm",
    });
  });

  test("fails when a required platform, asset, or asset digest is missing or mismatched", () => {
    const { fragments, assets } = fullFixture();

    expect(() =>
      assembleUpdaterJson({
        version: "3.6.0",
        notes: "notes",
        repo: "kristofferR/Chatpane",
        fragments: fragments.slice(1),
        assets,
      }),
    ).toThrow(/Missing updater platforms: darwin-aarch64, darwin-aarch64-app/);

    expect(() =>
      assembleUpdaterJson({
        version: "3.6.0",
        notes: "notes",
        repo: "kristofferR/Chatpane",
        fragments: [...fragments, fragments[0]!],
        assets,
      }),
    ).toThrow(/Duplicate updater entry for platform "darwin-aarch64"/);

    expect(() =>
      assembleUpdaterJson({
        version: "3.6.0",
        notes: "notes",
        repo: "kristofferR/Chatpane",
        fragments,
        assets: assets.filter((a) => a.name !== "Chatpane_3.6.0_lin_arm.rpm"),
      }),
    ).toThrow(/Release asset "Chatpane_3.6.0_lin_arm.rpm" for platform "linux-aarch64-rpm"/);

    expect(() =>
      assembleUpdaterJson({
        version: "3.6.0",
        notes: "notes",
        repo: "kristofferR/Chatpane",
        fragments,
        assets: assets.map((a) =>
          a.name === "Chatpane_3.6.0_mac_arm.dmg" ? { ...a, digest: `sha256:${h("f")}` } : a,
        ),
      }),
    ).toThrow(/Digest mismatch for "Chatpane_3.6.0_mac_arm.dmg"/);

    expect(() =>
      assembleUpdaterJson({
        version: "3.6.0",
        notes: "notes",
        repo: "kristofferR/Chatpane",
        fragments,
        assets: assets.map((a) =>
          a.name === "Chatpane_3.6.0_mac_arm.dmg" ? { id: a.id, name: a.name } : a,
        ),
      }),
    ).toThrow(/Digest mismatch for "Chatpane_3.6.0_mac_arm.dmg"/);
  });
});
