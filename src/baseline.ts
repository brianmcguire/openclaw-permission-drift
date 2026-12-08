import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { open, rename, unlink, writeFile } from "node:fs/promises";
import { MAX_FACTS, MAX_SNAPSHOT_BYTES, object, type Fact } from "./snapshot.js";

export type Baseline = { version: 1; id: string; savedAt: string; facts: Fact[] };
export const maxFileBytes = MAX_SNAPSHOT_BYTES + 1_024;

function validValue(value: unknown): boolean {
  if (typeof value === "string") return value.length <= 128;
  if (Array.isArray(value)) return value.every(item => typeof item === "string" && item.length <= 128);
  const privateList = object(value);
  return Boolean(privateList && Number.isSafeInteger(privateList.count) && Number(privateList.count) >= 0
    && typeof privateList.hash === "string" && /^[a-f0-9]{64}$/u.test(privateList.hash));
}

function validFact(value: unknown): boolean {
  const row = object(value);
  return Boolean(row && [row.area, row.subject, row.setting].every(
    part => typeof part === "string" && part.length > 0 && part.length <= 180,
  ) && validValue(row.value));
}

export async function readBaseline(path: string): Promise<Baseline | null> {
  let handle;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (object(error)?.code === "ENOENT") return null;
    throw error;
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > maxFileBytes) throw new Error("Invalid baseline file");
    const buffer = Buffer.alloc(maxFileBytes + 1);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead > maxFileBytes) throw new Error("Oversized baseline");
    const value = object(JSON.parse(buffer.toString("utf8", 0, bytesRead)));
    if (value?.version !== 1 || typeof value.id !== "string" || !/^[0-9a-f-]{36}$/u.test(value.id)
      || typeof value.savedAt !== "string" || !Number.isFinite(Date.parse(value.savedAt))
      || !Array.isArray(value.facts) || value.facts.length > MAX_FACTS || !value.facts.every(validFact)) {
      throw new Error("Invalid baseline contents");
    }
    return { version: 1, id: value.id, savedAt: value.savedAt, facts: value.facts };
  } finally {
    await handle.close();
  }
}

export async function saveBaseline(path: string, facts: Fact[], stillAuthorized: () => boolean): Promise<Baseline> {
  const baseline: Baseline = { version: 1, id: randomUUID(), savedAt: new Date().toISOString(), facts };
  const temp = `${path}.${baseline.id}.tmp`;
  try {
    await writeFile(temp, JSON.stringify(baseline), { flag: "wx", mode: 0o600, flush: true });
    if (!stillAuthorized()) throw new Error("Access changed");
    await rename(temp, path);
    return baseline;
  } finally {
    await unlink(temp).catch(() => {});
  }
}
