import type { StoreApi } from "zustand";
import { showToast } from "./components/Feedback";
import i18n from "./i18n";
import { takeSnapshot, type EditorState, type Snapshot } from "./store";

/** Puts the editor back, and lets that be undone too, so edits made since the snapshot are never lost. */
export function undoTo(store: StoreApi<EditorState>, snapshot: Snapshot) {
  const now = takeSnapshot(store.getState());
  store.getState().restore(snapshot);
  showToast(i18n.t("undone"), { owner: store, undo: () => store.getState().restore(now) });
}
