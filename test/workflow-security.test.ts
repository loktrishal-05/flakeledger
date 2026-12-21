import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const directory = new URL("../.github/workflows/", import.meta.url);

function unquote(value: string): string {
  const first = value[0];
  return (first === "'" || first === '"') && value.endsWith(first)
    ? value.slice(1, -1)
    : value;
}

// Parse block mapping entries in the repository's workflow format.
// Reject inline action mappings so they cannot bypass the pin check.
function checkWorkflow(source: string): void {
  let permissions = false;
  for (const raw of source.split("\n")) {
    const line = raw.split("#", 1)[0]!.trimEnd();
    const entry = line.trimStart().replace(/^-\s+/, "");
    const colon = entry.indexOf(":");
    if (colon < 0) continue;
    const key = unquote(entry.slice(0, colon).trimEnd());
    if (key === "permissions" && entry === line) permissions = true;
    if (key === "uses") {
      const action = unquote(entry.slice(colon + 1).trim());
      assert.match(action, /^[^@\s]+@[\da-fA-F]{40}$/, "Unpinned action: " + action);
    } else {
      assert.doesNotMatch(entry, /[,{]\s*["']?uses["']?\s*:/, "Use block syntax for actions");
    }
  }
  assert.ok(permissions, "Missing top-level permissions");
}

const workflows = readdirSync(directory).filter(name => /\.ya?ml$/i.test(name));
test("workflow directory declares at least one workflow", () => {
  assert.ok(workflows.length > 0);
});
for (const name of workflows) {
  test(`${name} declares permissions and pins every action`, () => {
    checkWorkflow(readFileSync(new URL(name, directory), "utf8"));
  });
}

test("rejects job-only permissions and mutable action references", () => {
  assert.throws(() => checkWorkflow("jobs:\n  build:\n    permissions: {}"), /Missing/);
  for (const entry of ["- uses: org/action@main", "'uses': org/job@v1", "- {uses: org/action@HEAD}"]) {
    assert.throws(() => checkWorkflow("permissions: {}\n  " + entry), /Unpinned|block syntax/);
  }
});

test("dependency review requires the dependency graph repository variable", () => {
  const source = readFileSync(new URL("dependency-review.yml", directory), "utf8");
  assert.ok(source.includes("\n  review:\n    if: ${{ vars.DEPENDENCY_GRAPH_ENABLED == 'true' }}\n"));
});
