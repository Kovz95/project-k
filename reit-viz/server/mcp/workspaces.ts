// The Workspaces menu's saved workspaces through the connector (components/WorkspaceManager.tsx): list_workspaces
// lists them and edit_workspace renames one, moves one into a folder, or renames or clears a folder, each with the
// manager's own post; delete_saved's `workspace` deletes one. Saving the session as it stands, or opening one, is the
// browser's: a workspace is every page's state in that tab, and opening one reloads the app.
//
// The autosave row (`__autosave__`, one per data mode) is how the app finds its last session at start-up
// (components/AutoSaveManager fetchBootState, by that name), and the manager never lists it: the connector never lists
// it, edits it or gives a workspace its name.
import { z } from "zod";
import type { Kit } from "./siteTools";

/** The app's autosave row's name (AutoSaveManager, WorkspaceManager's list leaves it out). */
export const AUTOSAVE_NAME = "__autosave__";

/** A saved workspace as GET /api/workspaces lists it: no state. */
export interface WorkspaceRow { id: number; name: string; folder: string | null; dataMode?: string; createdAt?: string; updatedAt?: string }

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The manager's list (fetchWorkspaces): every row but the autosave. */
export const savedWorkspaces = (rows: unknown): WorkspaceRow[] => (Array.isArray(rows) ? rows : [])
  .filter((w: any) => w && typeof w.name === "string" && w.name !== AUTOSAVE_NAME)
  .map((w: any) => ({ id: Number(w.id), name: w.name, folder: typeof w.folder === "string" && w.folder ? w.folder : null, dataMode: w.dataMode, createdAt: w.createdAt, updatedAt: w.updatedAt }));

export const workspaceShown = (w: WorkspaceRow): Record<string, unknown> => ({
  id: w.id, name: w.name, folder: w.folder, ...(w.dataMode ? { data_source: w.dataMode } : {}), ...(w.createdAt ? { created: w.createdAt } : {}), ...(w.updatedAt ? { updated: w.updatedAt } : {}),
});

/** One workspace by id or exact name (case aside); two of one name are told apart by id. */
export function workspaceOf(have: WorkspaceRow[], which: number | string): WorkspaceRow {
  const hits = typeof which === "number" ? have.filter((w) => w.id === which) : have.filter((w) => same(w.name, which));
  if (!hits.length) throw new Error(`no saved workspace ${typeof which === "number" ? `has id ${which}` : `is called "${which}"`}: list_workspaces has them`);
  if (hits.length > 1) throw new Error(`${hits.length} saved workspaces are called "${hits[0].name}" (ids ${hits.map((w) => w.id).join(", ")}): give the id`);
  return hits[0];
}

/** The folders as the manager lists them: each folder a workspace is in, in its sort, with how many. */
export const workspaceFolders = (have: WorkspaceRow[]) => Array.from(new Set(have.filter((w) => w.folder).map((w) => w.folder as string)))
  .sort((a, b) => a.localeCompare(b)).map((name) => ({ name, workspaces: have.filter((w) => w.folder === name).length }));

export function workspaceTools(k: Kit): void {
  const { tool, api, need, READ_ONLY } = k;
  const CHANGES = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
  const listed = async () => savedWorkspaces(need(await api.get("/api/workspaces"), "the saved workspaces"));

  tool("list_workspaces", {
    title: "Saved workspaces",
    description: "The workspaces saved from the Workspaces menu, newest first: each one's id, name, folder, the data source it was saved in, and when it was made and last saved; and the folders, with how many each holds. A workspace is the whole app as it stood in a tab (every page's settings); opening one reloads the app, which only the person can do there, and saving the session as it stands is the menu's own. `folder` keeps one folder's (an empty string the unfiled ones), `search` a word of the name.",
    inputSchema: { folder: z.string().max(80).optional(), search: z.string().max(80).optional() },
    annotations: { ...READ_ONLY, title: "Saved workspaces" },
  }, (async (a: { folder?: string; search?: string }) => {
    const have = await listed();
    const kept = have.filter((w) => (a.folder === undefined ? true : a.folder.trim() === "" ? w.folder === null : w.folder !== null && same(w.folder, a.folder))
      && (!a.search?.trim() || w.name.toLowerCase().includes(a.search.trim().toLowerCase())));
    return { saved: have.length, matching: kept.length, workspaces: kept.map(workspaceShown), folders: workspaceFolders(have), unfiled: have.filter((w) => w.folder === null).length };
  }));

  tool("edit_workspace", {
    title: "Rename or file a saved workspace",
    description: "What the Workspaces menu does to saved ones, with its own posts: `rename` a workspace (`workspace`: its id or exact name; `name`: the new one), `move` one into a `folder` (an empty string: Unfiled), `rename_folder` (`folder` and its new `name`; into a folder that exists, the two become one), or `unfile_folder` (the folder goes, its workspaces stay, unfiled). Its state is never changed: what it opens to stays as saved. A name another saved workspace has is refused, so each can still be found by name. delete_saved (kind `workspace`) deletes one.",
    inputSchema: {
      action: z.enum(["rename", "move", "rename_folder", "unfile_folder"]),
      workspace: z.union([z.number().int().positive(), z.string().min(1).max(120)]).optional(),
      name: z.string().max(120).optional(), folder: z.string().max(80).optional(),
    },
    annotations: { ...CHANGES, title: "Rename or file a saved workspace" },
  }, (async (a: { action: "rename" | "move" | "rename_folder" | "unfile_folder"; workspace?: number | string; name?: string; folder?: string }) => {
    const have = await listed();
    const autosaveName = (n: string) => { if (same(n, AUTOSAVE_NAME)) throw new Error(`"${AUTOSAVE_NAME}" is the app's own name for its last session: give another name`); };
    if (a.action === "rename" || a.action === "move") {
      if (a.workspace === undefined) throw new Error(`${a.action} needs \`workspace\`: its id or exact name (list_workspaces has them)`);
      const w = workspaceOf(have, a.workspace);
      if (a.action === "rename") {
        // The manager's rename (handleRename): the prompt's answer trimmed; nothing for an empty or unchanged one.
        const name = a.name?.trim();
        if (!name) throw new Error("rename needs the new `name`");
        autosaveName(name);
        if (name === w.name) return { changed: false, workspace: workspaceShown(w), note: "it already has this name" };
        const taken = have.find((x) => x.id !== w.id && same(x.name, name));
        if (taken) throw new Error(`another saved workspace is called "${taken.name}" (id ${taken.id}): give another name`);
        const now = need(await api.post(`/api/workspaces/${w.id}/update`, { name }), "renaming the workspace") as WorkspaceRow;
        return { changed: true, was: w.name, workspace: workspaceShown({ ...w, ...(now ?? {}), name: now?.name ?? name }) };
      }
      // The manager's move (handleMove): a folder, or null for Unfiled. Its menu offers the folders by their own
      // spelling, so a folder named in another case is that one.
      if (a.folder === undefined) throw new Error("move needs `folder` (an empty string for Unfiled)");
      const typed = a.folder.trim();
      const folder = typed ? workspaceFolders(have).find((f) => same(f.name, typed))?.name ?? typed : null;
      if (folder === w.folder) return { changed: false, workspace: workspaceShown(w), note: folder ? `it is already in ${folder}` : "it is already unfiled" };
      const now = need(await api.post(`/api/workspaces/${w.id}/move`, { folder }), "moving the workspace") as WorkspaceRow;
      return { changed: true, from: w.folder, workspace: workspaceShown({ ...w, ...(now ?? {}), folder: now?.folder ?? folder }) };
    }
    if (a.workspace !== undefined) throw new Error(`${a.action} works on a folder: give \`folder\`, not \`workspace\``);
    const folders = workspaceFolders(have);
    const oldName = a.folder?.trim() ? folders.find((f) => f.name === a.folder!.trim())?.name ?? folders.find((f) => same(f.name, a.folder!))?.name : undefined;
    if (!a.folder?.trim()) throw new Error(`${a.action} needs \`folder\`: one of ${folders.length ? folders.map((f) => `"${f.name}"`).join(", ") : "none: no workspace is in a folder"}`);
    if (!oldName) throw new Error(`no saved workspace is in a folder called "${a.folder.trim()}": ${folders.length ? `the folders are ${folders.map((f) => `"${f.name}"`).join(", ")}` : "no workspace is in a folder"}`);
    const inIt = have.filter((w) => w.folder === oldName).length;
    if (a.action === "rename_folder") {
      // The manager's folder rename (handleRenameFolder): the new name trimmed; nothing for an empty or unchanged one.
      const newName = a.name?.trim();
      if (!newName) throw new Error("rename_folder needs the folder's new `name`");
      if (newName === oldName) return { changed: false, folder: oldName, note: "it already has this name" };
      const into = folders.find((f) => f.name === newName);
      const r = need(await api.post("/api/workspace-folders/rename", { oldName, newName }), "renaming the folder") as { renamed?: number };
      return { changed: true, folder: newName, was: oldName, moved: r?.renamed ?? inIt, ...(into ? { merged: `"${newName}" already held ${into.workspaces}: the two are one folder now` } : {}) };
    }
    // The manager's folder delete (handleDeleteFolder): its workspaces go to Unfiled.
    const r = need(await api.post("/api/workspace-folders/delete", { name: oldName }), "clearing the folder") as { unfiled?: number };
    return { changed: true, folder: oldName, unfiled: r?.unfiled ?? inIt, note: "the folder is gone; its workspaces are kept, unfiled" };
  }), true);
}
