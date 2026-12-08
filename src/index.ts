import { join } from "node:path";
import { dispatchGatewayMethod } from "openclaw/plugin-sdk/gateway-method-runtime";
import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import { readBaseline, saveBaseline, type Baseline } from "./baseline.js";
import { compare, displayFacts, fingerprint, object, snapshot, type Fact, type Report } from "./snapshot.js";

function report(baseline: Baseline | null, facts: Fact[], revision: string): Report {
  return {
    baseline: baseline && { id: baseline.id, savedAt: baseline.savedAt },
    revision,
    checkedAt: new Date().toISOString(),
    changes: baseline ? compare(baseline.facts, facts) : [],
    current: displayFacts(facts),
  };
}

async function readCurrent() {
  const [settings, inventory] = await Promise.all([
    dispatchGatewayMethod("config.get", {}, { timeoutMs: 5_000 }),
    dispatchGatewayMethod("plugins.list", {}, { timeoutMs: 5_000 }),
  ]);
  const file = object(settings.payload);
  const config = object(file?.config);
  if (!settings.ok || file?.valid !== true || !config || !inventory.ok) {
    throw new Error("Gateway settings unavailable");
  }
  const facts = snapshot(config, object(inventory.payload)?.plugins);
  return { facts, revision: fingerprint(facts) };
}

export default definePluginEntry({
  id: "permission-drift",
  name: "Permission Drift",
  description: "Review OpenClaw permission and plugin changes against an approved baseline.",
  register(api) {
    const path = join(api.runtime.state.resolveStateDir(), "permission-drift-baseline.json");
    let saving = false;
    const scope = { scope: "operator.admin" } as const;
    const unavailable = { error: "Permission Drift could not read the Gateway settings or saved baseline." };

    api.registerGatewayMethod("permission-drift.report", async ({ signal, hasCurrentClientAuthority }) => {
      try {
        const [{ facts, revision }, baseline] = await Promise.all([readCurrent(), readBaseline(path)]);
        if (signal?.aborted || hasCurrentClientAuthority?.() === false) return unavailable;
        return report(baseline, facts, revision);
      } catch {
        return unavailable;
      }
    }, scope);

    api.registerGatewayMethod("permission-drift.save-baseline", async ({ params, signal, hasCurrentClientAuthority }) => {
      const { revision: expectedRevision, baselineId } = params;
      if (typeof expectedRevision !== "string" || !/^[a-f0-9]{64}$/u.test(expectedRevision)
        || !(baselineId === null || typeof baselineId === "string" && /^[a-f0-9-]{36}$/u.test(baselineId))) {
        return { error: "Check the current settings before saving a baseline." };
      }
      if (saving) return { error: "Another baseline is being saved. Refresh and try again." };
      saving = true;
      const stillAuthorized = () => !signal?.aborted && hasCurrentClientAuthority?.() !== false;
      try {
        const [{ facts, revision }, baseline] = await Promise.all([readCurrent(), readBaseline(path)]);
        if (expectedRevision !== revision || baselineId !== (baseline?.id ?? null)) {
          return { error: "Settings or the baseline changed since this review. Refresh before saving." };
        }
        if (!stillAuthorized()) return { error: "Your Gateway access changed. Refresh and try again." };
        const saved = await saveBaseline(path, facts, stillAuthorized);
        return report(saved, facts, revision);
      } catch {
        return { error: "Permission Drift could not save a baseline. Check the Gateway state directory." };
      } finally {
        saving = false;
      }
    }, scope);
  },
});
