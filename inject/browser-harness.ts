import { expect } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";

export const chromium =
  (Bun.env.CHROME_BIN && Bun.which(Bun.env.CHROME_BIN)) ||
  Bun.which("google-chrome") ||
  Bun.which("chromium");

export async function runBrowserHarness(
  name: string,
  entryContents: string,
  path: string,
  bodyHtml: string,
  virtualTimeBudget = 12000,
) {
  const directory = await mkdtemp(join(tmpdir(), `chatpane-${name}-`));
  try {
    const bundle = await build({
      stdin: { contents: entryContents, resolveDir: join(import.meta.dir, "src/messenger/lib") },
      bundle: true,
      write: false,
    });
    const html = `<!doctype html><html><body>${bodyHtml}<pre id="result">RUNNING</pre>
        <script>
        globalThis.__CHATPANE_I18N__ = ${JSON.stringify(globalThis.__CHATPANE_I18N__)};
        // Chromium's virtual clock runs timers more reliably than animation frames.
        window.requestAnimationFrame = callback => setTimeout(() => callback(performance.now()), 16);
        ${bundle.outputFiles[0]!.text}
        </script></body></html>`;
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } }),
    });
    try {
      const process = Bun.spawn(
        [
          chromium!,
          "--headless",
          "--disable-gpu",
          "--no-sandbox",
          "--no-first-run",
          `--user-data-dir=${join(directory, "profile")}`,
          `--virtual-time-budget=${virtualTimeBudget}`,
          "--dump-dom",
          new URL(path, server.url).href,
        ],
        { stdout: "pipe", stderr: "pipe", timeout: 30_000, killSignal: "SIGKILL" },
      );
      const [output, errors, exit] = await Promise.all([
        new Response(process.stdout).text(),
        new Response(process.stderr).text(),
        process.exited,
      ]);
      expect(exit, errors).toBe(0);
      expect(output.match(/<pre id="result">([^<]+)/)?.[1]).toBe("PASS");
    } finally {
      await server.stop(true);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
