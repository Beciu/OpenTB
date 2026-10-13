// Before this store reads storage: in the Android app, the favourites and
// settings brought from the server's other address (lib/appState).
import './appState';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

// Stops the user starred, kept in this browser. Oldest first, so the
// list keeps the order they were saved in.
//
// `groups` are sets of stops open together (a change between lines,
// say), starred from the arrivals panel while two or more stops are
// open; picking one opens all its stops again. A group is its set of
// stops: saving the same set again removes it.

export type StopGroup = { id: string; stopIds: string[] };

type FavouritesState = {
  ids: string[];
  groups: StopGroup[];
  toggle: (stopId: string) => void;
  toggleGroup: (stopIds: string[]) => void;
};

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((id) => b.includes(id));

export function findGroup(groups: StopGroup[], stopIds: string[]): StopGroup | undefined {
  return groups.find((g) => sameSet(g.stopIds, stopIds));
}

export const useFavourites = create<FavouritesState>()(
  persist(
    (set) => ({
      ids: [],
      groups: [],
      toggle: (stopId) => set((s) => ({
        ids: s.ids.includes(stopId) ? s.ids.filter((id) => id !== stopId) : [...s.ids, stopId],
      })),
      toggleGroup: (stopIds) => set((s) => {
        const found = findGroup(s.groups, stopIds);
        if (found) return { groups: s.groups.filter((g) => g !== found) };
        return { groups: [...s.groups, { id: `g${Date.now().toString(36)}`, stopIds: [...stopIds] }] };
      }),
    }),
    {
      name: 'opentb-favourite-stops',
      partialize: (s) => ({ ids: s.ids, groups: s.groups }),
      // Saved before groups existed: none yet.
      merge: (saved, current) => {
        const p = (saved ?? {}) as Partial<FavouritesState>;
        return { ...current, ids: Array.isArray(p.ids) ? p.ids : [], groups: Array.isArray(p.groups) ? p.groups : [] };
      },
    },
  ),
);
