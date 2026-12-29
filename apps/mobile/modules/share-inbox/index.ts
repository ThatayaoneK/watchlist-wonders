import { NativeModule, requireOptionalNativeModule } from "expo";

/** One share exactly as Android delivered it. The id becomes the capture's request id. */
export interface RawShare {
  id: string;
  text: string | null;
  title: string | null;
  receivedAt: number;
}

declare class ShareInboxModule extends NativeModule<{ onShare: () => void }> {
  pending(): RawShare[];
  remove(ids: string[]): void;
}

/** Null where the native part does not exist, such as iOS and the web. */
export default requireOptionalNativeModule<ShareInboxModule>("ShareInbox");
