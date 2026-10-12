// Before this store reads storage: in the Android app, the favourites and
// settings brought from the server's other address (lib/appState).
import './appState';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

// Stops the user starred, kept in this browser. Oldest first, so the
// list keeps the order they were saved in.

type FavouritesState = {
  ids: string[];
  toggle: (stopId: string) => void;
};

export const useFavourites = create<FavouritesState>()(
  persist(
    (set) => ({
      ids: [],
      toggle: (stopId) => set((s) => ({
        ids: s.ids.includes(stopId) ? s.ids.filter((id) => id !== stopId) : [...s.ids, stopId],
      })),
    }),
    { name: 'opentb-favourite-stops', partialize: (s) => ({ ids: s.ids }) },
  ),
);
