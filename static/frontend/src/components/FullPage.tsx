import { createContext, useContext } from 'react';

/**
 * Where a part shown as the whole page is drawn, and how it hides everything
 * else (title, choices, tabs) while it is open. Absent outside the app, where
 * such parts draw in place instead.
 */
export interface FullPageSlot {
  target: HTMLElement;
  show: (on: boolean) => void;
}

export const FullPageContext = createContext<FullPageSlot | null>(null);
export const useFullPage = (): FullPageSlot | null => useContext(FullPageContext);
