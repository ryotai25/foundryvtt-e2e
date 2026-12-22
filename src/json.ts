import { readFileSync } from "node:fs";

export type JsonObject = Readonly<Record<string, unknown>>;

export function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readJsonObject(path: string): JsonObject {
  const value: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isObject(value)) throw new Error(`${path} does not contain a JSON object`);
  return value;
}

/** Read a required string property, naming the source in the error. */
export function requireString(object: JsonObject, key: string, source: string): string {
  const value = object[key];
  if (typeof value !== "string" || value === "") {
    throw new Error(`${source}: "${key}" must be a non-empty string`);
  }
  return value;
}
