import { invoke } from "@tauri-apps/api/core";
import type { NoteData } from "@/types";

const pending = new Map<string, Promise<NoteData>>();

/** Share concurrent reads for the same workspace revision and note. */
export function readNote(path: string, scope: string, version: number): Promise<NoteData> {
  const key = JSON.stringify([scope, version, path]);
  const existing = pending.get(key);
  if (existing) return existing;
  const request = invoke<NoteData>("read_note", { path }).finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}
