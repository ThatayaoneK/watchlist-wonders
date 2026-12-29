package app.watchmarks.shareinbox

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Bundle
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener

class ShareInboxPackage : Package {
  override fun createReactActivityLifecycleListeners(activityContext: Context): List<ReactActivityLifecycleListener> =
    listOf(ShareInboxListener(activityContext.applicationContext))
}

private class ShareInboxListener(private val context: Context) : ReactActivityLifecycleListener {
  /** The app was not running. */
  override fun onCreate(activity: Activity?, savedInstanceState: Bundle?) {
    ShareQueue.consume(context, activity?.intent)
  }

  /** The app was already open or in the background. */
  override fun onNewIntent(intent: Intent?): Boolean {
    ShareQueue.consume(context, intent)
    return false
  }
}
