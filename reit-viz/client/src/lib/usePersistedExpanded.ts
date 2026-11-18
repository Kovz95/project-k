// Expanded / open state (one expanded key, a set of keys, or an open/closed toggle) that rides
// the workspace (entry `expanded:<key>`; a Set is stored as an array).
//   usePersistedExpanded(key, init) — drop-in for useState.
//   useExpandedSync(key, value, setValue) — add to EXISTING state (keeps its own initialiser,
//     e.g. a localStorage read); the value at mount counts as the default (not written until changed).
import { useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useWorkspaceSync } from "./workspaceContext";

type Expandable = Set<string> | string | null | boolean;
const isStrArr = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
const isKey = (v: unknown): v is string | null => v === null || typeof v === "string";
const setJson = (s: Set<string>) => JSON.stringify([...s].sort());

export function useExpandedSync<S extends Expandable>(persistKey: string | null, value: S, setValue: (v: S) => void) {
  const initial = useRef(value).current;
  const isSet = initial instanceof Set;
  const isBool = typeof initial === "boolean";
  const key = persistKey ? "expanded:" + persistKey : null;
  const initialSetJson = isSet ? setJson(initial as Set<string>) : "";
  // One sync per shape keeps the types simple; only the one matching the shape is keyed.
  useWorkspaceSync<string[]>(isSet ? key : null, isSet ? [...(value as Set<string>)] : [], (arr) => setValue(new Set(arr) as S), {
    valid: isStrArr,
    isDefault: (arr) => JSON.stringify([...arr].sort()) === initialSetJson,
  });
  useWorkspaceSync<string | null>(isSet || isBool ? null : key, isSet || isBool ? null : (value as string | null), (v) => setValue(v as S), {
    valid: isKey,
    isDefault: (v) => v === initial,
  });
  useWorkspaceSync<boolean>(isBool ? key : null, isBool ? (value as boolean) : false, (v) => setValue(v as S), {
    valid: (v): v is boolean => typeof v === "boolean",
    isDefault: (v) => v === initial,
  });
}

export function usePersistedExpanded<S extends Expandable>(persistKey: string, initial: S): [S, Dispatch<SetStateAction<S>>] {
  const [value, setValue] = useState<S>(initial);
  useExpandedSync<S>(persistKey, value, setValue);
  return [value, setValue];
}
