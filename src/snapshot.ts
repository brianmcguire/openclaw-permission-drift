import { createHash } from "node:crypto";

export const MAX_FACTS = 2_500;
export const MAX_SNAPSHOT_BYTES = 512_000;

type JsonRecord = Record<string, unknown>;
type FactValue = string | string[] | { count: number; hash: string };
export type Fact = { area: string; subject: string; setting: string; value: FactValue };
export type DisplayFact = Omit<Fact, "value"> & { value: string };
export type Change = Omit<Fact, "value"> & {
  kind: "Added" | "Removed" | "Changed";
  before: string;
  after: string;
  membershipChanged: boolean;
};
export type Report = {
  baseline: { id: string; savedAt: string } | null;
  revision: string;
  checkedAt: string;
  changes: Change[];
  current: DisplayFact[];
};

export function object(value: unknown): JsonRecord | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : undefined;
}

export function fingerprint(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

const identifier = /^[a-z0-9_@*][a-z0-9_.@:/+*-]{0,127}$/iu;
const sorted = (values: string[]) => [...new Set(values)].sort();
const key = ({ area, subject, setting }: Omit<Fact, "value">) => JSON.stringify([area, subject, setting]);

export function snapshot(config: JsonRecord, plugins: unknown): Fact[] {
  if (!Array.isArray(plugins)) throw new Error("Missing plugin inventory");
  const facts: Fact[] = [];

  function add(area: string, subject: string, setting: string, value: FactValue) {
    if (facts.length >= MAX_FACTS) throw new Error("Too many tracked settings");
    facts.push({ area, subject, setting, value });
  }

  function collect(
    area: string, subject: string, source: unknown,
    fields: Readonly<Record<string, string>>, listFields: readonly string[] = [],
    privateLists: readonly string[] = [],
  ) {
    const row = object(source);
    if (!row) return;
    for (const [field, label] of Object.entries(fields)) {
      const value = row[field];
      if (typeof value === "boolean" || typeof value === "string" && identifier.test(value)) {
        add(area, subject, label, String(value));
      }
    }
    for (const field of listFields) {
      const list = row[field];
      if (!Array.isArray(list)) continue;
      if (list.some(value => typeof value !== "string" || !identifier.test(value))) {
        throw new Error("Unsupported policy selector");
      }
      add(area, subject, field, sorted(list));
    }
    for (const field of privateLists) {
      const list = row[field];
      if (!Array.isArray(list)) continue;
      if (list.some(value => typeof value !== "string" && typeof value !== "number")) {
        throw new Error("Unsupported channel allowlist");
      }
      const members = sorted(list.map(String));
      add(area, subject, field, { count: members.length, hash: fingerprint(members) });
    }
  }

  function tools(subject: string, toolConfig: unknown) {
    collect("Tools", subject, toolConfig, { profile: "Profile" }, ["allow", "alsoAllow", "deny"]);
    collect("Execution", subject, object(toolConfig)?.exec,
      { host: "Host", security: "Security", ask: "Approval prompt", strictInlineEval: "Strict inline eval" });
  }

  tools("Gateway", config.tools);
  const agents = object(config.agents);
  const roster = Array.isArray(agents?.list) ? agents.list : [];
  for (const candidate of roster) {
    const agent = object(candidate);
    if (typeof agent?.id !== "string" || !identifier.test(agent.id)) continue;
    const subject = `Agent ${agent.id}`;
    add("Agents", subject, "Configured", "true");
    tools(subject, agent.tools);
    collect("Execution", subject, agent.sandbox, { mode: "Sandbox mode" });
  }
  collect("Execution", "Agent defaults", object(agents?.defaults)?.sandbox, { mode: "Sandbox mode" });

  function channel(subject: string, source: unknown) {
    collect("Channels", subject, source,
      { enabled: "Enabled", dmPolicy: "Direct-message policy", groupPolicy: "Group policy" },
      [], ["allowFrom", "groupAllowFrom"]);
  }
  for (const [id, value] of Object.entries(object(config.channels) ?? {})) {
    if (!identifier.test(id)) continue;
    channel(id, value);
    for (const [account, settings] of Object.entries(object(object(value)?.accounts) ?? {})) {
      channel(`${id} / account ${fingerprint(account).slice(0, 12)}`, settings);
    }
  }

  collect("Plugins", "Gateway policy", config.plugins, { enabled: "Enabled" }, ["allow", "deny"]);
  for (const row of plugins) {
    const plugin = object(row);
    if (plugin?.installed !== true || typeof plugin.id !== "string" || !identifier.test(plugin.id)) continue;
    add("Plugins", plugin.id, "Installed", "true");
    collect("Plugins", plugin.id, plugin, { enabled: "Enabled", version: "Version", origin: "Source type" });
  }

  facts.sort((a, b) => key(a).localeCompare(key(b), "en"));
  if (new Set(facts.map(key)).size !== facts.length
    || Buffer.byteLength(JSON.stringify(facts)) > MAX_SNAPSHOT_BYTES) {
    throw new Error("Duplicate or oversized settings");
  }
  return facts;
}

function display(value: FactValue | undefined): string {
  if (value === undefined) return "Not set";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.length ? value.join(", ") : "Empty list";
  return `${value.count} ${value.count === 1 ? "entry" : "entries"}`;
}

export function displayFacts(facts: Fact[]): DisplayFact[] {
  return facts.map(({ area, subject, setting, value }) => ({ area, subject, setting, value: display(value) }));
}

export function compare(baseline: Fact[], current: Fact[]): Change[] {
  const before = new Map(baseline.map(fact => [key(fact), fact]));
  const after = new Map(current.map(fact => [key(fact), fact]));
  const changes: Change[] = [];
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const previous = before.get(id);
    const next = after.get(id);
    const fact = next ?? previous;
    if (!fact || JSON.stringify(previous?.value) === JSON.stringify(next?.value)) continue;
    changes.push({
      area: fact.area, subject: fact.subject, setting: fact.setting,
      kind: !previous ? "Added" : !next ? "Removed" : "Changed",
      before: display(previous?.value), after: display(next?.value),
      membershipChanged: Boolean(previous && next && object(previous.value) && object(next.value)),
    });
  }
  return changes;
}
