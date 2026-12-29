import { expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Model the public assets on GitHub. Only the manifests cross release boundaries.
test.skipIf(process.platform === "win32")(
  "skipped releases always route old clients through the signed bridge",
  () => {
    const cwd = mkdtempSync(join(tmpdir(), "chatpane feeds "));
    const file = (name: string) => join(cwd, name);
    const write = (name: string, content: string) => writeFileSync(file(name), content);
    try {
      write(
        "gh",
        `#!/bin/sh
set -eu
[ "$*" = "release download v3.6.0 --pattern latest-v2.json --output -" ]
cat published-bridge.json
`,
      );
      chmodSync(file("gh"), 0o755);
      const prepare = () =>
        Bun.spawnSync(["bash", join(import.meta.dir, "updater-feeds.sh")], {
          cwd,
          env: {
            ...process.env,
            PATH: `${cwd}:${process.env.PATH}`,
            MACOS_BRIDGE_TAG: "v3.6.0",
          },
        }).exitCode;
      const bridge = '{"version":"3.6.0","platforms":{"darwin-x86_64":{"signature":"bridge"}}}';
      const current = '{"version":"4.1.0"}';
      write("latest-v2.json", current);
      expect(prepare()).not.toBe(0);
      write("published-bridge.json", bridge);
      expect(prepare()).toBe(0);
      expect(readFileSync(file("latest.json"), "utf8")).toBe(bridge);
      expect(readFileSync(file("latest-v2.json"), "utf8")).toBe(current);
      write("published-bridge.json", current);
      expect(prepare()).not.toBe(0);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  },
);
