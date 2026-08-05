package com.arona.app

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import java.io.ByteArrayOutputStream
import java.io.File

class MainActivity : AppCompatActivity() {

    companion object {
        private const val PREFS = "arona_prefs"
        private const val KEY_URL = "server_url"
        private const val DEFAULT_URL = "http://192.168.1.100:5000"
        private const val CAMERA_FILE = "camera_capture.jpg"
    }

    private lateinit var webView: WebView
    private var serverUrl = ""
    private var speechRecognizer: SpeechRecognizer? = null
    private var pendingPhotoText = ""

    private val cameraLauncher =
        registerForActivityResult(ActivityResultContracts.TakePicture()) { success ->
            val file = File(cacheDir, CAMERA_FILE)
            if (success && file.exists()) {
                val bitmap = decodeSampledBitmap(file, 1024)
                val stream = ByteArrayOutputStream()
                bitmap.compress(Bitmap.CompressFormat.JPEG, 70, stream)
                val b64 = Base64.encodeToString(stream.toByteArray(), Base64.NO_WRAP)
                webView.evaluateJavascript(
                    "window.onAndroidPhoto && window.onAndroidPhoto('$b64', ${jsString(pendingPhotoText)})",
                    null
                )
            } else {
                webView.evaluateJavascript(
                    "window.onAndroidPhoto && window.onAndroidPhoto('', ${jsString(pendingPhotoText)})",
                    null
                )
            }
            file.delete()
        }

    private val permissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { result ->
            val micGranted = result[Manifest.permission.RECORD_AUDIO] == true
            if (micGranted) {
                Toast.makeText(this, "Mic siap. Sentuh tombol Mic di halaman.", Toast.LENGTH_SHORT).show()
            }
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        webView = findViewById(R.id.webview)
        setupWebView()

        val prefs = getSharedPreferences(PREFS, MODE_PRIVATE)
        serverUrl = prefs.getString(KEY_URL, "") ?: ""

        findViewById<TextView>(R.id.btn_server).setOnClickListener { showUrlDialog() }

        if (serverUrl.isBlank()) {
            showUrlDialog(firstRun = true)
        } else {
            loadServer(serverUrl)
        }
    }

    private fun setupWebView() {
        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        webView.settings.mediaPlaybackRequiresUserGesture = false
        webView.settings.allowFileAccess = true
        webView.settings.mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
        webView.addJavascriptInterface(this, "AndroidBridge")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                return false
            }

            override fun onReceivedError(
                view: WebView,
                request: WebResourceRequest,
                error: android.webkit.WebResourceError
            ) {
                if (request.isForMainFrame) {
                    Toast.makeText(
                        this@MainActivity,
                        "Tidak bisa terhubung ke server: $serverUrl",
                        Toast.LENGTH_LONG
                    ).show()
                    showUrlDialog()
                }
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                request.grant(request.resources)
            }
        }
    }

    private fun loadServer(url: String) {
        serverUrl = url
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(KEY_URL, url).apply()
        webView.loadUrl(url)
    }

    private fun showUrlDialog(firstRun: Boolean = false) {
        val input = EditText(this).apply {
            hint = "http://192.168.1.100:5000"
            setText(serverUrl.ifBlank { DEFAULT_URL })
            setSingleLine(true)
        }
        val margin = (16 * resources.displayMetrics.density).toInt()
        val container = LinearLayout(this).apply {
            setPadding(margin, margin, margin, 0)
            addView(input)
        }
        AlertDialog.Builder(this)
            .setTitle(if (firstRun) "Masukkan alamat server Arona" else "Ganti server")
            .setMessage("Server Arona harus berjalan di PC, lalu masukkan IP LAN PC (contoh: http://192.168.1.100:5000).")
            .setView(container)
            .setPositiveButton("Hubungkan") { _, _ ->
                var url = input.text.toString().trim()
                if (url.isEmpty()) {
                    loadServer(DEFAULT_URL)
                    return@setPositiveButton
                }
                if (!url.startsWith("http://") && !url.startsWith("https://")) {
                    url = "http://$url"
                }
                loadServer(url)
            }
            .setNegativeButton(if (firstRun) "Tutup" else "Batal", null)
            .setCancelable(false)
            .show()
    }

    override fun onDestroy() {
        speechRecognizer?.destroy()
        super.onDestroy()
    }

    // ------------------------------------------------------------------
    // JS bridge (dipanggil dari halaman web)
    // ------------------------------------------------------------------

    @JavascriptInterface
    fun startMic() {
        runOnUiThread {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                != PackageManager.PERMISSION_GRANTED
            ) {
                permissionLauncher.launch(arrayOf(Manifest.permission.RECORD_AUDIO))
                return@runOnUiThread
            }

            speechRecognizer?.destroy()
            speechRecognizer = SpeechRecognizer.createSpeechRecognizer(this)
            speechRecognizer?.setRecognitionListener(object : RecognitionListener {
                override fun onResults(results: android.os.Bundle?) {
                    val matches = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                    val text = matches?.firstOrNull() ?: ""
                    if (text.isNotBlank()) {
                        webView.evaluateJavascript(
                            "window.onAndroidMicResult && window.onAndroidMicResult(${jsString(text)})",
                            null
                        )
                    } else {
                        webView.evaluateJavascript("window.onAndroidMicResult && window.onAndroidMicResult('')", null)
                    }
                }

                override fun onError(error: Int) {
                    webView.evaluateJavascript("window.onAndroidMicResult && window.onAndroidMicResult('')", null)
                }

                override fun onReadyForSpeech(params: android.os.Bundle?) {}
                override fun onBeginningOfSpeech() {}
                override fun onRmsChanged(rmsdB: Float) {}
                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEndOfSpeech() {}
                override fun onPartialResults(partialResults: android.os.Bundle?) {}
                override fun onEvent(eventType: Int, params: android.os.Bundle?) {}
            })

            val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, "id-ID")
                putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false)
            }
            speechRecognizer?.startListening(intent)
        }
    }

    @JavascriptInterface
    fun stopMic() {
        runOnUiThread {
            speechRecognizer?.stopListening()
        }
    }

    @JavascriptInterface
    fun takePhoto(text: String) {
        runOnUiThread {
            pendingPhotoText = text
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
                != PackageManager.PERMISSION_GRANTED
            ) {
                permissionLauncher.launch(arrayOf(Manifest.permission.CAMERA))
                return@runOnUiThread
            }
            val file = File(cacheDir, CAMERA_FILE)
            if (file.exists()) file.delete()
            val uri: Uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", file)
            cameraLauncher.launch(uri)
        }
    }

    private fun decodeSampledBitmap(file: File, reqSize: Int): Bitmap {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.absolutePath, bounds)
        var sample = 1
        while (bounds.outWidth / sample >= reqSize * 2 || bounds.outHeight / sample >= reqSize * 2) {
            sample *= 2
        }
        val opts = BitmapFactory.Options().apply { inSampleSize = sample }
        return BitmapFactory.decodeFile(file.absolutePath, opts)
    }

    private fun jsString(s: String): String {
        val escaped = s
            .replace("\\", "\\\\")
            .replace("'", "\\'")
            .replace("\n", "\\n")
            .replace("\r", "\\r")
        return "'$escaped'"
    }
}
