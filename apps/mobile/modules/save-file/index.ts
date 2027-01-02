import { requireOptionalNativeModule } from "expo";

interface SaveFileModule {
  /** Asks where the file should go and writes it there. False when the person chose no place. */
  save(name: string, mimeType: string, text: string): Promise<boolean>;
}

/** Null where the native part does not exist, such as iOS and the web. */
export default requireOptionalNativeModule<SaveFileModule>("SaveFile");
