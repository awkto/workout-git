package app.workout

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.util.AtomicFile
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONObject
import java.io.File
import java.time.LocalDate

private const val HOST = "app.workout.invalid"

/** Shows the app page (docs/phone.html, packed into the APK) and gives it what a web page can't do: files, network, timers that ding. */
class MainActivity : Activity() {
    private lateinit var web: WebView

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        web = WebView(this)
        web.setBackgroundColor(getColor(R.color.app))
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        web.settings.textZoom = 100
        web.isVerticalScrollBarEnabled = false
        web.webChromeClient = WebChromeClient()
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest) = true   // only our own page, ever

            /** The packed files get a made-up https address, so the page works exactly as it does on the web. Nothing is fetched for it. */
            override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest): WebResourceResponse? {
                if (r.url.host != HOST) return null
                val path = r.url.path.orEmpty().trimStart('/')
                val type = when (path.substringAfterLast('.')) {
                    "html" -> "text/html"; "js" -> "text/javascript"; "css" -> "text/css"; "json", "webmanifest" -> "application/json"
                    "svg" -> "image/svg+xml"; "png" -> "image/png"; "ttf" -> "font/ttf"; else -> "application/octet-stream"
                }
                return try { WebResourceResponse(type, "utf-8", assets.open(path)) }
                catch (e: java.io.IOException) { WebResourceResponse("text/plain", "utf-8", 404, "Not found", emptyMap(), null) }
            }

            /** Android may stop the page to free memory while we are in the background; everything is on disk, so just load it again. */
            override fun onRenderProcessGone(v: WebView, d: RenderProcessGoneDetail): Boolean {
                recreate()
                return true
            }
        }
        web.addJavascriptInterface(Bridge(), "Native")
        setContentView(web)
        web.loadUrl("https://$HOST/phone.html")
        if (Build.VERSION.SDK_INT >= 33) requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() = web.evaluateJavascript("window.__back?__back():false") { if (it != "true") moveTaskToBack(true) }

    override fun onDestroy() {
        web.destroy()
        super.onDestroy()
    }

    inner class Bridge {
        private fun file(key: String) = File(filesDir, key.filter { it.isLetterOrDigit() } + ".json")

        @JavascriptInterface
        fun load(key: String): String? = try { AtomicFile(file(key)).readFully().decodeToString() } catch (e: java.io.IOException) { null }

        /** Written to a new file first, so a crash never leaves half a file. The first save of a day keeps yesterday's. */
        @JavascriptInterface
        @Synchronized
        fun save(key: String, text: String) {
            val f = file(key)
            if (key == "state" && f.exists()) {
                val dir = File(filesDir, "backups").apply { mkdirs() }
                val copy = File(dir, "${LocalDate.now()}.json")
                if (!copy.exists()) {
                    f.copyTo(copy)
                    dir.listFiles()?.sortedByDescending { it.name }?.drop(10)?.forEach { it.delete() }
                }
            }
            val a = AtomicFile(f)
            val out = a.startWrite()
            try { out.write(text.encodeToByteArray()); a.finishWrite(out) } catch (e: Exception) { a.failWrite(out); throw e }
        }

        @JavascriptInterface
        fun copy(text: String) = runOnUiThread { getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("", text)) }

        @JavascriptInterface
        fun ding(options: String) = JSONObject(options).let { Sound.ding(this@MainActivity, it, it.optBoolean("small")) }

        @JavascriptInterface
        fun timer(state: String) = runOnUiThread { TimerService.update(this@MainActivity, state) }

        @JavascriptInterface
        fun open(url: String) = runOnUiThread { if (url.startsWith("https://")) startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }

        /** Is the app exempt from battery saving, so the timers keep running? */
        @JavascriptInterface
        fun keepOk(): Boolean = getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(packageName)

        @SuppressLint("BatteryLife")
        @JavascriptInterface
        fun askKeep() = runOnUiThread {
            try { startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName"))) }
            catch (e: Exception) { startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) }
        }

        @JavascriptInterface
        fun version(): Int = packageManager.getPackageInfo(packageName, 0).longVersionCode()

        @JavascriptInterface
        fun versionName(): String = packageManager.getPackageInfo(packageName, 0).versionName ?: ""

        @Suppress("DEPRECATION")
        private fun android.content.pm.PackageInfo.longVersionCode() = versionCode
    }
}
