import { useNetworkState } from "expo-network";

/** False only when the phone itself says it has no connection, so an unsure answer never stops anything. */
export const useOnline = (): boolean => useNetworkState().isConnected !== false;

const bookmarks = (count: number) => (count === 1 ? "Your bookmark" : `Your ${count} bookmarks`);
export const savedWhenOnline = (count = 1): string => `${bookmarks(count)} will be saved when you're online`;
export const notSavedYet = (count: number): string => `${bookmarks(count)} ${count === 1 ? "isn't" : "aren't"} saved yet`;
