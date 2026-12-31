package app.watchmarks.shareinbox

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.util.Base64
import android.util.Log
import java.io.File
import kotlin.math.max
import kotlin.math.roundToInt

/** Shared pictures, made small enough to send, in the app's own storage until the server has them. */
object SharedImages {
  private const val LONGEST_SIDE = 1280
  /** In base64 this stays under the server's limit of 700,000 characters. */
  private const val MAX_BYTES = 500_000

  private fun file(context: Context, id: String): File {
    require(id.matches(Regex("[0-9a-fA-F-]{36}")))
    return File(File(context.applicationContext.filesDir, "shared-images").apply { mkdirs() }, "$id.jpg")
  }

  /** Returns false when the picture can't be read, so that the share is still reported to the person. */
  fun store(context: Context, id: String, uri: Uri?): Boolean {
    // Another app must not be able to point at a file that only this app can read.
    if (uri == null || uri.scheme != "content" || uri.authority?.startsWith(context.packageName) == true) return false
    return try {
      val resolver = context.contentResolver
      val size = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, size) }
      val longest = max(size.outWidth, size.outHeight)
      if (longest <= 0) return false
      var sample = 1
      while (longest / (sample * 2) >= LONGEST_SIDE) sample *= 2
      val read = resolver.openInputStream(uri)?.use {
        BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample })
      } ?: return false
      val scale = LONGEST_SIDE.toFloat() / max(read.width, read.height)
      val picture = if (scale >= 1) read
      else Bitmap.createScaledBitmap(read, max(1, (read.width * scale).roundToInt()), max(1, (read.height * scale).roundToInt()), true)
      val target = file(context, id)
      for (quality in listOf(82, 65, 45, 25)) {
        target.outputStream().use { picture.compress(Bitmap.CompressFormat.JPEG, quality, it) }
        if (target.length() <= MAX_BYTES) return true
      }
      target.delete()
      false
    } catch (error: Exception) {
      Log.w("ShareInbox", "The shared picture can't be read: ${error.javaClass.simpleName}")
      false
    } catch (_: OutOfMemoryError) {
      false
    }
  }

  fun read(context: Context, id: String): String? =
    file(context, id).takeIf { it.exists() }?.let { Base64.encodeToString(it.readBytes(), Base64.NO_WRAP) }

  fun remove(context: Context, id: String) {
    file(context, id).delete()
  }
}
