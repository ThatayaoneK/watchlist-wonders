package app.watchmarks.savefile

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import expo.modules.kotlin.activityresult.AppContextActivityResultContract
import expo.modules.kotlin.activityresult.AppContextActivityResultLauncher
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.IOException
import java.io.Serializable
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private data class NewFile(val name: String, val mimeType: String) : Serializable

/** Android's own screen for choosing where a new file goes. Null when the person went back. */
private class NewFileContract : AppContextActivityResultContract<NewFile, Uri?> {
  override fun createIntent(context: Context, input: NewFile): Intent =
    Intent(Intent.ACTION_CREATE_DOCUMENT)
      .addCategory(Intent.CATEGORY_OPENABLE)
      .setType(input.mimeType)
      .putExtra(Intent.EXTRA_TITLE, input.name)

  override fun parseResult(input: NewFile, resultCode: Int, intent: Intent?): Uri? =
    if (resultCode == Activity.RESULT_OK) intent?.data else null
}

class SaveFileModule : Module() {
  private lateinit var launcher: AppContextActivityResultLauncher<NewFile, Uri?>

  override fun definition() = ModuleDefinition {
    Name("SaveFile")

    RegisterActivityContracts {
      launcher = registerForActivityResult(NewFileContract())
    }

    AsyncFunction("save") Coroutine { name: String, mimeType: String, text: String ->
      val uri = launcher.launch(NewFile(name, mimeType))
      if (uri != null) withContext(Dispatchers.IO) { write(uri, text) }
      return@Coroutine uri != null
    }
  }

  private fun write(uri: Uri, text: String) {
    val resolver = (appContext.reactContext ?: throw Exceptions.ReactContextLost()).contentResolver
    try {
      val stream = resolver.openOutputStream(uri, "wt") ?: throw IOException("The chosen place can't be written to")
      stream.use { it.write(text.toByteArray()) }
    } catch (error: Exception) {
      // Android already made the file, and an empty one would look like a copy.
      runCatching { DocumentsContract.deleteDocument(resolver, uri) }
      throw error
    }
  }
}
