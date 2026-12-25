import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { completionScript } from "../src/completion.ts";
import { resolveExecutable } from "../src/exec-path.ts";

const commands = "exec watch sessions models config mcp stats run resume supervise repro radar passport dashboard doctor verify-run report redteam completion".split(" ");
for (const shell of ["bash", "zsh", "fish", "powershell"] as const) {
  const script = completionScript(shell);
  test(shell + " covers the CLI vocabulary", () => {
    const words = new Set(script.split(/[^a-z-]+/));
    for (const word of [...commands, ...("help version model agent theme motion plain no-color cwd " +
      "list show export import delete verify test auto full reduced off json " +
      "file session continue run-dir repo minutes publish max-seed").split(" ")]) {
      assert.ok(words.has(word) || words.has("--" + word), word);
    }
  });

  test(shell + " accepts the completion script", t => {
    let executable;
    try {
      executable = resolveExecutable(shell === "powershell" ? "pwsh" : shell);
    } catch {
      return t.skip(shell + " unavailable");
    }
    const args = shell === "powershell"
      ? ["-NoProfile", "-Command", "$ErrorActionPreference='Stop'; [scriptblock]::Create([Console]::In.ReadToEnd()).Invoke()"]
      : ["-n"];
    const result = spawnSync(executable, args, { input: script, encoding: "utf8" });
    assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  });
}

test("rejects unknown shell names before file access", () => {
  assert.throws(() => completionScript("../unknown" as "bash"), /Unsupported/);
});

test("the completion command prints a script per shell and rejects unknown shells", async t => {
  const { main } = await import("../src/cli.ts");
  const write = t.mock.method(process.stdout, "write", () => true);
  const error = t.mock.method(console, "error", () => {});
  for (const shell of ["bash", "zsh", "fish", "powershell"]) assert.equal(await main(["completion", shell]), 0);
  assert.equal(write.mock.calls.length, 4);
  assert.equal(await main(["completion", "csh"]), 2);
  assert.match(String(error.mock.calls[0]!.arguments[0]), /Usage: flakeledger completion/);
});
