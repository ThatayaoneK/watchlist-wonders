import { NativeModule, requireOptionalNativeModule } from "expo";

/** One share exactly as Android delivered it. The id becomes the capture's request id. */
export interface RawShare {
  id: string;
  text: string | null;
  title: string | null;
  receivedAt: number;
  /** A picture was shared. Read it with `image`. */
  image: boolean;
}

declare class ShareInboxModule extends NativeModule<{ onShare: () => void }> {
  pending(): RawShare[];
  remove(ids: string[]): void;
  /** The stored picture as a small JPEG in base64, or null when it is gone. */
  image(id: string): Promise<string | null>;
  removeImage(id: string): Promise<void>;
}

/** Null where the native part does not exist, such as iOS and the web. */
export default requireOptionalNativeModule<ShareInboxModule>("ShareInbox");
