import { createContext, useContext } from "react";

/**
 * How much of a main screen's bottom is covered by the floating bar and the save results above it.
 * Lists add this under their last item, so that everything can be scrolled clear of the bar.
 */
export const DockContext = createContext(0);
export const useDock = () => useContext(DockContext);
