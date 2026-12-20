package com.example

import android.annotation.SuppressLint
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.webkit.ConsoleMessage
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.io.ByteArrayInputStream
import java.io.IOException

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView

    companion object {
        private const val LOCAL_HOST = "appassets.androidplatform.net"
        private const val ASSETS_PREFIX = "/assets/"
        private const val ENTRY_URL = "https://$LOCAL_HOST${ASSETS_PREFIX}index.html"
        private const val BG_COLOR = 0xFF020611.toInt()
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT)
        )
        super.onCreate(savedInstanceState)

        val root = FrameLayout(this).apply {
            setBackgroundColor(BG_COLOR)
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        webView = WebView(this).apply {
            setBackgroundColor(BG_COLOR)
            overScrollMode = View.OVER_SCROLL_NEVER
            isHorizontalScrollBarEnabled = false
            isVerticalScrollBarEnabled = false
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )

            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                mediaPlaybackRequiresUserGesture = false
                allowFileAccess = false
                allowContentAccess = false
                setSupportZoom(false)
                builtInZoomControls = false
                displayZoomControls = false
                useWideViewPort = true
                loadWithOverviewMode = true
                cacheMode = WebSettings.LOAD_DEFAULT
            }

            webChromeClient = object : WebChromeClient() {
                override fun onConsoleMessage(consoleMessage: ConsoleMessage?): Boolean {
                    return true
                }
            }

            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest
                ): WebResourceResponse? {
                    val uri = request.url ?: return null
                    if (uri.scheme == "https" && uri.host == LOCAL_HOST) {
                        return serveOfflineAsset(uri)
                    }
                    // Strictly offline: block any unintended remote fetches cleanly
                    return WebResourceResponse(
                        "text/plain",
                        "UTF-8",
                        403,
                        "Offline Mode",
                        emptyMap(),
                        ByteArrayInputStream(ByteArray(0))
                    )
                }

                override fun shouldOverrideUrlLoading(
                    view: WebView,
                    request: WebResourceRequest
                ): Boolean {
                    val uri = request.url ?: return true
                    return !(uri.scheme == "https" && uri.host == LOCAL_HOST)
                }
            }
        }

        root.addView(webView)
        setContentView(root)

        ViewCompat.setOnApplyWindowInsetsListener(root) { v, windowInsets ->
            val insets = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            v.setPadding(insets.left, insets.top, insets.right, insets.bottom)
            windowInsets
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript(
                    """
                    (function() {
                      var menu = document.getElementById('menu');
                      var dismiss = document.getElementById('btnDismissMenu');
                      if (menu && menu.classList.contains('show') && dismiss && !dismiss.disabled) {
                        menu.classList.remove('show');
                        return 'dismissed_menu';
                      }
                      var endBtn = document.getElementById('btnEndCombat');
                      if (endBtn && endBtn.style.display !== 'none') {
                        endBtn.click();
                        return 'closed_combat';
                      }
                      return 'exit';
                    })();
                    """.trimIndent()
                ) { result ->
                    if (result == "\"exit\"") {
                        moveTaskToBack(true)
                    }
                }
            }
        })

        if (savedInstanceState == null) {
            webView.loadUrl(ENTRY_URL)
        } else {
            webView.restoreState(savedInstanceState)
        }
    }

    private fun serveOfflineAsset(uri: Uri): WebResourceResponse {
        val rawPath = uri.path ?: ""
        val relative = rawPath.removePrefix(ASSETS_PREFIX).trimStart('/')
        val normalized = normalizeAssetPath(relative.ifEmpty { "index.html" })
        if (normalized == null) {
            return notFoundResponse()
        }

        val resolvedPath = if (normalized == "favicon.ico") {
            "assets/astral-front-icon.png"
        } else {
            normalized
        }
        val assetPath = "www/$resolvedPath"
        return try {
            val stream = assets.open(assetPath)
            val mimeType = guessMimeType(resolvedPath)
            val headers = mapOf(
                "Access-Control-Allow-Origin" to "https://$LOCAL_HOST",
                "Cache-Control" to "no-cache"
            )
            WebResourceResponse(mimeType, "UTF-8", 200, "OK", headers, stream)
        } catch (_: IOException) {
            notFoundResponse()
        }
    }

    private fun normalizeAssetPath(path: String): String? {
        val segments = mutableListOf<String>()
        for (part in path.split('/')) {
            when {
                part.isEmpty() || part == "." -> continue
                part == ".." -> return null
                else -> segments.add(part)
            }
        }
        return if (segments.isEmpty()) null else segments.joinToString("/")
    }

    private fun guessMimeType(path: String): String {
        return when (path.substringAfterLast('.', "").lowercase()) {
            "html", "htm" -> "text/html"
            "css" -> "text/css"
            "js", "mjs" -> "application/javascript"
            "json" -> "application/json"
            "svg" -> "image/svg+xml"
            "png" -> "image/png"
            "jpg", "jpeg" -> "image/jpeg"
            "webp" -> "image/webp"
            "woff2" -> "font/woff2"
            else -> "application/octet-stream"
        }
    }

    private fun notFoundResponse(): WebResourceResponse {
        return WebResourceResponse(
            "text/plain",
            "UTF-8",
            404,
            "Not Found",
            emptyMap(),
            ByteArrayInputStream(ByteArray(0))
        )
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    override fun onResume() {
        super.onResume()
        webView.onResume()
        webView.resumeTimers()
    }

    override fun onPause() {
        webView.onPause()
        webView.pauseTimers()
        super.onPause()
    }

    override fun onDestroy() {
        (webView.parent as? ViewGroup)?.removeView(webView)
        webView.destroy()
        super.onDestroy()
    }
}
