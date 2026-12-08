import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { maxFileBytes, readBaseline, saveBaseline } from "../dist/baseline.js";
import { compare, displayFacts, fingerprint, snapshot } from "../dist/snapshot.js";

test("compares configured policy and installed inventory, ignoring ordering and catalog-only rows", () => {
  const settings = { tools: { allow: ["read", "write"], exec: { ask: "always" } } };
  const plugins = [{ id: "example", installed: true, enabled: true, version: "1.0.0", origin: "local" }];
  const baseline = snapshot(settings, plugins);
  assert.equal(fingerprint(baseline), fingerprint(snapshot(
    { tools: { allow: ["write", "read", "read"], exec: { ask: "always" } } },
    [...plugins, { id: "catalog", installed: false, version: "2.0.0" }],
  )));
  const current = snapshot({ tools: { allow: ["exec"], exec: { ask: "on-miss" } } },
    [{ ...plugins[0], enabled: false, version: "1.0.1" }]);
  assert.deepEqual(compare(baseline, current).map(({ setting, before, after }) => [setting, before, after]), [
    ["Approval prompt", "always", "on-miss"],
    ["Enabled", "true", "false"],
    ["Version", "1.0.0", "1.0.1"],
    ["allow", "read, write", "exec"],
  ]);
});

test("detects same-size membership changes without retaining raw user or account IDs", () => {
  const config = member => ({ channels: { telegram: {
    botToken: "synthetic-token",
    accounts: { privateAccount: { dmPolicy: "allowlist", allowFrom: [member] } },
  } } });
  const before = snapshot(config("synthetic-peer-a"), []);
  const after = snapshot(config("synthetic-peer-b"), []);
  assert.ok(!JSON.stringify(before).includes("synthetic-"));
  assert.ok(!JSON.stringify(before).includes("privateAccount"));
  const [change] = compare(before, after);
  assert.equal(change.membershipChanged, true);
  assert.equal(change.before, change.after);
  assert.equal(change.after, "1 entry");
  assert.ok(!JSON.stringify(displayFacts(before)).includes(before.find(fact => fact.setting === "allowFrom").value.hash));
});

test("tracks added and removed policy fields separately", () => {
  const before = snapshot({ agents: { list: [{ id: "reports", tools: { deny: ["exec"] } }] } }, []);
  const after = snapshot({ agents: { list: [{ id: "reports", tools: { alsoAllow: ["read"] } }] } }, []);
  assert.deepEqual(compare(before, after).map(({ setting, kind }) => [setting, kind]), [
    ["deny", "Removed"], ["alsoAllow", "Added"],
  ]);
});

test("baseline survives a read, rejects oversized and symlinked files, and aborts before replacing", async () => {
  const dir = await mkdtemp(join(tmpdir(), "permission-drift-unit-"));
  try {
    const path = join(dir, "baseline.json");
    assert.equal(await readBaseline(path), null);
    const facts = snapshot({ tools: { profile: "minimal" } }, []);
    const first = await saveBaseline(path, facts, () => true);
    assert.deepEqual(await readBaseline(path), first);
    assert.equal((await stat(path)).mode & 0o077, 0);
    await assert.rejects(saveBaseline(path, [], () => false), /Access changed/);
    assert.deepEqual(JSON.parse(await readFile(path, "utf8")), first);
    const link = join(dir, "link");
    await symlink(path, link);
    await assert.rejects(readBaseline(link));
    await writeFile(path, "x".repeat(maxFileBytes + 1));
    await assert.rejects(readBaseline(path), /Invalid baseline file/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
