// Expanded state (one expanded key, a set of expanded keys, or an open/closed toggle) that rides the workspace
// (entry `expanded:<key>`; a Set is stored as an array). Drop-in for useState.
import { useState, type Dispatch, type SetStateAction } from "react";
import { useWorkspaceSync } from "./workspaceContext";

const isStrArr = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
const isKey = (v: unknown): v is string | null => v === null || typeof v === "string";

export function usePersistedExpanded<S extends Set<string> | string | null | boolean>(
  persistKey: string,
  initial: S,
): [S, Dispatch<SetStateAction<S>>] {
  const [value, setValue] = useState<S>(initial);
  const isSet = initial instanceof Set;
  const isBool = typeof initial === "boolean";
  const key = "expanded:" + persistKey;
  // Two syncs keep the types simple; only the one matching the shape is keyed.
  useWorkspaceSync<string[]>(isSet ? key : null, isSet ? [...(value as Set<string>)] : [], (arr) => setValue(new Set(arr) as S), {
    valid: isStrArr,
    isDefault: (arr) => arr.length === 0,
  });
  useWorkspaceSync<string | null>(isSet || isBool ? null : key, isSet || isBool ? null : (value as string | null), (v) => setValue(v as S), {
    valid: isKey,
    isDefault: (v) => v === null,
  });
  useWorkspaceSync<boolean>(isBool ? key : null, isBool ? (value as boolean) : false, (v) => setValue(v as S), {
    valid: (v): v is boolean => typeof v === "boolean",
    isDefault: (v) => v === initial,
  });
  return [value, setValue];
}
