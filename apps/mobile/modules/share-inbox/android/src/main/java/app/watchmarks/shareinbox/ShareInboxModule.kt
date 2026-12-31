package app.watchmarks.shareinbox

import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ShareInboxModule : Module() {
  private val context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("ShareInbox")
    Events("onShare")

    OnCreate { ShareQueue.onAdded = { sendEvent("onShare") } }
    OnDestroy { ShareQueue.onAdded = null }

    Function("pending") { ShareQueue.list(context) }
    Function("remove") { ids: List<String> -> ShareQueue.remove(context, ids) }
    AsyncFunction("image") { id: String -> SharedImages.read(context, id) }
    AsyncFunction("removeImage") { id: String -> SharedImages.remove(context, id) }
  }
}
