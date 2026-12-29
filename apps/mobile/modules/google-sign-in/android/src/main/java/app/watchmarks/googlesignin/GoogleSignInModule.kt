package app.watchmarks.googlesignin

import androidx.credentials.ClearCredentialStateRequest
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.GetCredentialProviderConfigurationException
import androidx.credentials.exceptions.GetCredentialUnsupportedException
import androidx.credentials.exceptions.NoCredentialException
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private class GoogleSignInException(code: String, cause: Throwable?) :
  CodedException(code, cause?.message ?: "Google sign-in failed", cause)

class GoogleSignInModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("GoogleSignIn")

    AsyncFunction("getIdToken") Coroutine { webClientId: String ->
      withContext(Dispatchers.Main) { getIdToken(webClientId) }
    }

    AsyncFunction("clear") Coroutine { ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      CredentialManager.create(context).clearCredentialState(ClearCredentialStateRequest())
    }
  }

  private suspend fun getIdToken(webClientId: String): String {
    val activity = appContext.currentActivity ?: throw Exceptions.MissingActivity()
    val request = GetCredentialRequest.Builder()
      .addCredentialOption(GetSignInWithGoogleOption.Builder(webClientId).build())
      .build()
    val credential = try {
      CredentialManager.create(activity).getCredential(activity, request).credential
    } catch (error: GetCredentialException) {
      throw GoogleSignInException(codeOf(error), error)
    }
    if (credential !is CustomCredential || credential.type != GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
      throw GoogleSignInException("google/failed", null)
    }
    return GoogleIdTokenCredential.createFrom(credential.data).idToken
  }

  /**
   * Google starts its own setup errors with a number, such as "[28444] Developer console is not set up
   * correctly". Some arrive as a cancellation, so the number is checked first.
   */
  private fun codeOf(error: GetCredentialException) = when {
    Regex("\\[(10|16|28444)]").containsMatchIn(error.message.orEmpty()) -> "google/not-set-up"
    error is GetCredentialCancellationException -> "google/cancelled"
    error is NoCredentialException || error is GetCredentialProviderConfigurationException ||
      error is GetCredentialUnsupportedException -> "google/unavailable"
    else -> "google/failed"
  }
}
