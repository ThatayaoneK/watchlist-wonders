package app.watchmarks.shareinbox

import android.content.Context
import android.content.Intent
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/**
 * Keeps every share on disk from the moment Android delivers it until the app
 * has stored it for an account. Nothing is lost when the app is closed, the
 * person is signed out, or several shares arrive before JavaScript is running.
 */
object ShareQueue {
  private const val PREFERENCES = "watchmarks_share_inbox"
  private const val KEY = "shares"
  private const val MAX_TEXT = 10_000
  private const val MAX_TITLE = 500

  @Volatile
  var onAdded: (() -> Unit)? = null

  /** Takes the share out of the intent, so that recreating the screen can't save it twice. */
  fun consume(context: Context, intent: Intent?) {
    if (intent == null || intent.action != Intent.ACTION_SEND) return
    val isImage = intent.type?.startsWith("image/") == true
    if (!isImage && intent.type?.startsWith("text/") != true) return
    val fromHistory = intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
    if (!fromHistory) {
      val id = UUID.randomUUID().toString()
      add(
        context,
        id,
        // Read now, because the permission to read the picture ends with this screen.
        isImage && SharedImages.store(context, id, streamOf(intent)),
        intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()?.take(MAX_TEXT),
        // The title of a picture is its file name.
        if (isImage) null else (intent.getCharSequenceExtra(Intent.EXTRA_TITLE) ?: intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT))?.toString()?.take(MAX_TITLE),
      )
    }
    intent.action = Intent.ACTION_MAIN
    intent.removeExtra(Intent.EXTRA_STREAM)
    intent.removeExtra(Intent.EXTRA_TEXT)
    intent.removeExtra(Intent.EXTRA_TITLE)
    intent.removeExtra(Intent.EXTRA_SUBJECT)
  }

  @Suppress("DEPRECATION")
  private fun streamOf(intent: Intent): Uri? = intent.getParcelableExtra(Intent.EXTRA_STREAM)

  @Synchronized
  private fun add(context: Context, id: String, image: Boolean, text: String?, title: String?) {
    val shares = read(context)
    shares.put(
      JSONObject()
        .put("id", id)
        .put("image", image)
        .put("text", text ?: JSONObject.NULL)
        .put("title", title ?: JSONObject.NULL)
        .put("receivedAt", System.currentTimeMillis()),
    )
    write(context, shares)
    onAdded?.invoke()
  }

  @Synchronized
  fun list(context: Context): List<Map<String, Any?>> {
    val shares = read(context)
    return (0 until shares.length()).map { index ->
      val share = shares.getJSONObject(index)
      mapOf(
        "id" to share.getString("id"),
        "text" to if (share.isNull("text")) null else share.getString("text"),
        "title" to if (share.isNull("title")) null else share.getString("title"),
        "image" to share.optBoolean("image"),
        "receivedAt" to share.getLong("receivedAt").toDouble(),
      )
    }
  }

  @Synchronized
  fun remove(context: Context, ids: List<String>) {
    val shares = read(context)
    val kept = JSONArray()
    for (index in 0 until shares.length()) {
      val share = shares.getJSONObject(index)
      if (share.getString("id") !in ids) kept.put(share)
    }
    write(context, kept)
  }

  private fun preferences(context: Context) =
    context.applicationContext.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)

  private fun read(context: Context): JSONArray =
    try { JSONArray(preferences(context).getString(KEY, null) ?: "[]") } catch (_: org.json.JSONException) { JSONArray() }

  // commit() waits for the disk, because the process can be stopped right after a share.
  private fun write(context: Context, shares: JSONArray) {
    preferences(context).edit().putString(KEY, shares.toString()).commit()
  }
}
