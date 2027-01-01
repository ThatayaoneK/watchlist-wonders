import { createContext, useContext } from "react";

export interface Selection {
  /** Null when nothing is being chosen. An empty set means choosing has started. */
  ids: ReadonlySet<string> | null;
  start: (id?: string) => void;
  toggle: (id: string) => void;
  add: (ids: string[]) => void;
  stop: () => void;
}

/** Without a provider, posters only open. */
export const SelectionContext = createContext<Selection>({ ids: null, start: () => {}, toggle: () => {}, add: () => {}, stop: () => {} });
export const useSelection = () => useContext(SelectionContext);
