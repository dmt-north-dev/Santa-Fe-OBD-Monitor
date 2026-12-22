package com.northdevstudio.santafeobd

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import android.view.View
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewAssetLoader
import com.northdevstudio.santafeobd.camera.CameraRuntime
import com.northdevstudio.santafeobd.data.transport.UsbCh340Transport
import org.json.JSONObject

/**
 * Process-wide owner of the single WebView + native OBD bridge.
 * Lives independently from MainActivity so the foreground service can keep
 * polling engine hours while the Activity is in the background.
 */
object ObdSession {
    private const val APP_ASSETS_HOST = "appassets.androidplatform.net"
    private const val APP_ASSETS_URL = "https://$APP_ASSETS_HOST/assets/www/index.html"
    private const val NATIVE_BRIDGE_NAME = "__SANTA_FE_NATIVE__"
    private const val SHUTDOWN_FLUSH_DELAY_MS = 600L
    private const val PERMISSION_RETRY_DELAY_MS = 250L
    private const val PREFS_NAME = "santafe_obd_prefs"
    private const val KEY_ACCENT_THEME = "accent_theme"
    private const val KEY_HOURS_BACKUP = "santafe_obd_hours_backup_v1"

    interface StartupListener {
        fun onWebViewProgress(percent: Int)
        fun onPageFinished()
        fun onAppReady()
        fun onAccentThemeChanged(themeId: String)
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val resumeCoordinator = UsbResumeCoordinator()

    val isUiVisible: Boolean
        get() = resumeCoordinator.isUiVisible

    @Volatile
    var loadProgress: Int = 0
        private set

    @Volatile
    var isPageFinished: Boolean = false
        private set

    @Volatile
    var isAppReady: Boolean = false
        private set

    @Volatile
    var startupListener: StartupListener? = null

    /** Opens the system document picker for saving a trip file; owned by MainActivity. */
    @Volatile
    var tripFileSaver: ((fileName: String, mimeType: String, bytes: ByteArray) -> Boolean)? = null

    /** Requests runtime location permissions (or opens app settings); owned by MainActivity. */
    @Volatile
    var locationPermissionRequester: (() -> Boolean)? = null

    /** Opens the system document picker for a local camera JSON import; owned by MainActivity. */
    @Volatile
    var cameraDbImporter: (() -> Boolean)? = null

    /** True while the web layer reports a running engine (rpm >= 300). Drives the service wakelock. */
    @Volatile
    var engineActive: Boolean = false
        private set

    /** Invoked on the main thread whenever [engineActive] changes. Owned by EngineHoursService. */
    @Volatile
    var engineStateListener: Runnable? = null

    private var webView: WebView? = null
    private var nativeBridge: NativeObdBridge? = null
    private var cameraRuntime: CameraRuntime? = null
    private var backgroundSpeedPoller: BackgroundSpeedPoller? = null
    private var appContextRef: Context? = null
    private var backgroundTickActive: Boolean = false
    private val backgroundTickRunnable: Runnable = Runnable {
        if (!backgroundTickActive) return@Runnable
        val view = webView ?: run {
            backgroundTickActive = false
            return@Runnable
        }
        if (!BackgroundJsTick.shouldTick(isUiVisible, resumeCoordinator.pageLoaded, true)) {
            backgroundTickActive = false
            return@Runnable
        }
        view.evaluateJavascript(BackgroundJsTick.TICK_SCRIPT, null)
        mainHandler.postDelayed(backgroundTickRunnable, BackgroundJsTick.TICK_INTERVAL_MS)
    }

    @Volatile
    private var pendingTab: String? = null

    @Volatile
    private var pendingPillMode: String? = null

    @Volatile
    private var pendingGpsStatusJson: String? = null

    @Volatile
    private var pendingCameraStateJson: String? = null

    @SuppressLint("SetJavaScriptEnabled")
    fun ensureStarted(context: Context): WebView {
        checkMainThread()
        val app = context.applicationContext
        webView?.let { return it }
        appContextRef = app

        val cacheResult = WebViewCacheCleaner.cleanIfApkUpdated(app, PREFS_NAME)

        val loader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(app))
            .build()

        val bridge = NativeObdBridge(
            appContext = app,
            transport = UsbCh340Transport(
                context = app,
                allowPermissionPrompt = { resumeCoordinator.allowPermissionPrompt() },
                onPermissionPromptSuppressed = { resumeCoordinator.onPermissionPromptSuppressed() },
            ),
            onResult = { requestId, ok, payload ->
                deliverNativeResult(requestId, ok, payload)
            },
        )
        bridge.onEngineState = { active -> onEngineState(active) }
        bridge.onAppReady = { onWebAppReady() }
        bridge.onAccentThemeChanged = { themeId -> onAccentThemeChanged(app, themeId) }
        bridge.onSaveHoursBackup = { json -> saveHoursBackup(app, json) }
        bridge.onLoadHoursBackup = { loadHoursBackup(app) }
        bridge.onSaveTripFile = { fileName, mimeType, bytes ->
            tripFileSaver?.invoke(fileName, mimeType, bytes) ?: false
        }
        val runtime = CameraRuntime(
            context = app,
            uiVisibleProvider = { isUiVisible },
            onStatusJsonChanged = { json -> notifyGpsStatusChanged(json) },
            onCameraStateJsonChanged = { json -> notifyCameraStateChanged(json) },
        )
        cameraRuntime = runtime
        bridge.onGetGpsStatus = { cameraRuntime?.currentStatusJson().orEmpty() }
        bridge.onRequestLocationPermission = { locationPermissionRequester?.invoke() ?: false }
        bridge.onOpenLocationSettings = { openLocationSettings(app) }
        bridge.onRefreshCameraDb = { cameraRuntime?.refreshDatabase(force = true) ?: false }
        bridge.onGetCameraState = { cameraRuntime?.currentStateJson().orEmpty() }
        bridge.onSetCameraEnabled = { enabled -> cameraRuntime?.setEnabled(enabled) ?: false }
        bridge.onSetCameraToleranceKmh = { toleranceKmh -> cameraRuntime?.setToleranceKmh(toleranceKmh) ?: false }
        bridge.onSetCameraPillOverspeed = { enabled -> cameraRuntime?.setFloatingPillOverspeed(enabled) ?: false }
        bridge.onSetCameraSoundEnabled = { enabled -> cameraRuntime?.setCameraSoundEnabled(enabled) ?: false }
        bridge.onSetCameraHazardSoundEnabled = { enabled -> cameraRuntime?.setHazardSoundEnabled(enabled) ?: false }
        bridge.onSetCameraSoundVolume = { volume -> cameraRuntime?.setSoundVolumePercent(volume) ?: false }
        bridge.onSetCameraSoundDuckMusic = { enabled -> cameraRuntime?.setSoundDuckMusic(enabled) ?: false }
        bridge.onSetCameraSoundChannel = { channel -> cameraRuntime?.setSoundChannel(channel) ?: false }
        bridge.onSetCameraWarnWithoutOverspeed = { enabled -> cameraRuntime?.setWarnWithoutOverspeed(enabled) ?: false }
        bridge.onPlayCameraSoundTest = { scenario -> cameraRuntime?.playSoundTest(scenario) ?: false }
        bridge.onSaveCameraFeedUrl = { url -> cameraRuntime?.saveFeedUrl(url) ?: false }
        bridge.onImportCameraDb = { cameraDbImporter?.invoke() ?: false }
        val speedProbe = if (BuildConfig.DEBUG) ObdSpeedProbe() else null
        bridge.onSpeedSample = { command, speedKmh, _ ->
            runtime.onSpeedSample(speedKmh)
            if (speedProbe != null) {
                Log.d(
                    ObdSpeedProbe.LOG_TAG,
                    speedProbe.formatSample(
                        command = command,
                        elapsedMs = SystemClock.elapsedRealtime(),
                        speedKmh = speedKmh,
                        uiVisible = isUiVisible,
                        engineActive = engineActive,
                    ),
                )
            }
        }
        nativeBridge = bridge
        val speedPoller = BackgroundSpeedPoller(
            shouldPoll = {
                BackgroundSpeedPolling.shouldPoll(
                    uiVisible = isUiVisible,
                    cameraEnabled = runtime.settings.enabled,
                    adapterAttached = bridge.hasAdapter(),
                    engineActive = engineActive,
                    jsSpeedFresh = BackgroundSpeedPolling.isJsSpeedFresh(
                        lastSampleMs = bridge.lastJsSpeedSampleElapsedMs(),
                        nowMs = SystemClock.elapsedRealtime(),
                    ),
                )
            },
            pollSpeed = { bridge.pollSpeedWhileHidden() },
        )
        backgroundSpeedPoller = speedPoller

        loadProgress = 0
        isPageFinished = false
        isAppReady = false
        pendingTab = null
        pendingPillMode = null
        pendingGpsStatusJson = null
        pendingCameraStateJson = null

        val created = createWebView(app, loader, clearHttpCache = cacheResult.cleaned)
        created.addJavascriptInterface(bridge, NATIVE_BRIDGE_NAME)
        webView = created
        resumeCoordinator.resetSession()
        val versionedUrl = "$APP_ASSETS_URL?v=${Uri.encode(cacheResult.stamp)}"
        created.loadUrl(versionedUrl)
        runtime.start()
        speedPoller.start()
        return created
    }

    private fun syncBackgroundTickPump() {
        val shouldRun = BackgroundJsTick.shouldTick(
            uiVisible = isUiVisible,
            pageLoaded = resumeCoordinator.pageLoaded,
            viewAvailable = webView != null,
        )
        if (shouldRun && !backgroundTickActive) {
            backgroundTickActive = true
            mainHandler.removeCallbacks(backgroundTickRunnable)
            mainHandler.postDelayed(backgroundTickRunnable, BackgroundJsTick.TICK_INTERVAL_MS)
        } else if (!shouldRun && backgroundTickActive) {
            backgroundTickActive = false
            mainHandler.removeCallbacks(backgroundTickRunnable)
        }
    }

    fun loadSavedAccentTheme(context: Context): String {
        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return SplashAccentPalette.normalizeThemeId(prefs.getString(KEY_ACCENT_THEME, null))
    }

    fun setUiVisible(visible: Boolean) {
        if (resumeCoordinator.onUiVisibleChanged(visible)) {
            resumeBridge()
        }
        cameraRuntime?.onUiVisibilityChanged(visible)
        syncBackgroundTickPump()
    }

    fun onLocationPermissionChanged() {
        mainHandler.post {
            cameraRuntime?.onPermissionOrSettingsChanged()
        }
    }

    private fun openLocationSettings(appContext: Context) {
        mainHandler.post {
            runCatching {
                val intent = Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                appContext.startActivity(intent)
            }
        }
    }

    fun resumeBridge() {
        if (!resumeCoordinator.pageLoaded) return
        val bridge = nativeBridge ?: return
        if (!bridge.hasAdapter()) return
        mainHandler.post {
            val view = webView ?: return@post
            if (!resumeCoordinator.pageLoaded) return@post
            view.evaluateJavascript(
                "window.__SANTA_FE_NATIVE_RESUME__ && window.__SANTA_FE_NATIVE_RESUME__()",
                null,
            )
        }
    }

    fun hasAdapter(): Boolean = nativeBridge?.hasAdapter() == true

    /** Requests navigation to a dashboard tab; delivered now or queued until the page is ready. */
    fun requestOpenTab(tabId: String) {
        val normalized = tabId.trim()
        if (normalized.isEmpty()) return
        mainHandler.post {
            checkMainThread()
            pendingTab = normalized
            deliverPendingTab()
        }
    }

    private fun deliverPendingTab() {
        checkMainThread()
        val tab = pendingTab ?: return
        val view = webView ?: return
        if (!isPageFinished) return
        pendingTab = null
        val literal = JSONObject.quote(tab)
        view.evaluateJavascript(
            "(function(){try{var t=$literal;" +
                "if(typeof window.__SANTA_FE_OPEN_TAB__==='function'){window.__SANTA_FE_OPEN_TAB__(t);return 'delivered';}" +
                "window.__SANTA_FE_PENDING_TAB__=t;return 'queued';}catch(e){return 'error:'+e;}})()",
            null,
        )
    }

    /** Notifies the web layer that the pill content mode was cycled natively; delivered now or queued until ready. */
    fun notifyPillModeChanged(mode: String) {
        val normalized = mode.trim()
        if (normalized.isEmpty()) return
        mainHandler.post {
            checkMainThread()
            pendingPillMode = normalized
            deliverPendingPillMode()
        }
    }

    private fun deliverPendingPillMode() {
        checkMainThread()
        val mode = pendingPillMode ?: return
        val view = webView ?: return
        if (!isPageFinished) return
        pendingPillMode = null
        val literal = JSONObject.quote(mode)
        view.evaluateJavascript(
            "(function(){try{var m=$literal;" +
                "if(typeof window.__SANTA_FE_PILL_MODE_CHANGED__==='function'){window.__SANTA_FE_PILL_MODE_CHANGED__(m);return 'delivered';}" +
                "window.__SANTA_FE_PENDING_PILL_MODE__=m;return 'queued';}catch(e){return 'error:'+e;}})()",
            null,
        )
    }

    private fun notifyGpsStatusChanged(json: String) {
        if (json.isBlank()) return
        mainHandler.post {
            checkMainThread()
            pendingGpsStatusJson = json
            deliverPendingGpsStatus()
        }
    }

    private fun deliverPendingGpsStatus() {
        checkMainThread()
        val payload = pendingGpsStatusJson ?: return
        val view = webView ?: return
        if (!isPageFinished) return
        pendingGpsStatusJson = null
        val literal = JSONObject.quote(payload)
        view.evaluateJavascript(
            "(function(){try{var s=$literal;" +
                "if(typeof window.__SANTA_FE_GPS_STATE__==='function'){window.__SANTA_FE_GPS_STATE__(s);return 'delivered';}" +
                "window.__SANTA_FE_PENDING_GPS_STATE__=s;return 'queued';}catch(e){return 'error:'+e;}})()",
            null,
        )
    }

    private fun notifyCameraStateChanged(json: String) {
        if (json.isBlank()) return
        mainHandler.post {
            checkMainThread()
            pendingCameraStateJson = json
            deliverPendingCameraState()
        }
    }

    private fun deliverPendingCameraState() {
        checkMainThread()
        val payload = pendingCameraStateJson ?: return
        val view = webView ?: return
        if (!isPageFinished) return
        pendingCameraStateJson = null
        val literal = JSONObject.quote(payload)
        view.evaluateJavascript(
            "(function(){try{var s=$literal;" +
                "if(typeof window.__SANTA_FE_CAMERA_STATE__==='function'){window.__SANTA_FE_CAMERA_STATE__(s);return 'delivered';}" +
                "window.__SANTA_FE_PENDING_CAMERA_STATE__=s;return 'queued';}catch(e){return 'error:'+e;}})()",
            null,
        )
    }

    /** Imports a camera feed JSON chosen via the system document picker; owned by MainActivity. */
    fun importCameraDb(uri: Uri) {
        mainHandler.post {
            val runtime = cameraRuntime ?: return@post
            val app = appContextRef ?: return@post
            val resolver = app.contentResolver
            runtime.importDatabase {
                resolver.openInputStream(uri)
                    ?: throw IllegalStateException("Не удалось открыть выбранный файл")
            }
        }
    }

    private fun onEngineState(active: Boolean) {
        if (engineActive == active) return
        engineActive = active
        mainHandler.post { engineStateListener?.run() }
    }

    private fun onWebAppReady() {
        isAppReady = true
        loadProgress = 100
        mainHandler.post {
            deliverPendingTab()
            deliverPendingPillMode()
            deliverPendingGpsStatus()
            deliverPendingCameraState()
            val listener = startupListener
            if (listener != null) {
                listener.onAppReady()
            } else {
                notifySplashDismissed()
            }
        }
    }

    fun notifySplashDismissed() {
        mainHandler.post {
            val view = webView ?: return@post
            view.evaluateJavascript(
                "window.__SANTA_FE_SPLASH_DISMISSED__ && window.__SANTA_FE_SPLASH_DISMISSED__()",
                null,
            )
        }
    }

    private fun onAccentThemeChanged(appContext: Context, rawThemeId: String) {
        val normalized = SplashAccentPalette.normalizeThemeId(rawThemeId)
        appContext
            .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_ACCENT_THEME, normalized)
            .apply()
        mainHandler.post { startupListener?.onAccentThemeChanged(normalized) }
    }

    private fun saveHoursBackup(appContext: Context, json: String): Boolean {
        return appContext
            .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_HOURS_BACKUP, json)
            .commit()
    }

    private fun loadHoursBackup(appContext: Context): String {
        return appContext
            .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_HOURS_BACKUP, "")
            .orEmpty()
    }

    /**
     * Releases the headless WebView, USB port and bridge scope once the service is gone.
     * Never tears anything down while the Activity is visible: it owns the same WebView.
     */
    fun shutdown() {
        checkMainThread()
        val view = webView ?: return
        // Persist hours first; evaluateJavascript is async, so destroy is delayed.
        if (resumeCoordinator.pageLoaded) {
            view.evaluateJavascript(
                "window.__SANTA_FE_FLUSH_HOURS__ && window.__SANTA_FE_FLUSH_HOURS__()",
                null,
            )
        }
        if (isUiVisible) return
        mainHandler.postDelayed({
            if (isUiVisible || webView !== view) return@postDelayed
            backgroundTickActive = false
            mainHandler.removeCallbacks(backgroundTickRunnable)
            backgroundSpeedPoller?.stop()
            backgroundSpeedPoller = null
            cameraRuntime?.stop()
            cameraRuntime = null
            nativeBridge?.dispose()
            nativeBridge = null
            webView = null
            resumeCoordinator.resetSession()
            loadProgress = 0
            isPageFinished = false
            isAppReady = false
            engineActive = false
            pendingPillMode = null
            pendingGpsStatusJson = null
            pendingCameraStateJson = null
            (view.parent as? android.view.ViewGroup)?.removeView(view)
            view.destroy()
        }, SHUTDOWN_FLUSH_DELAY_MS)
    }

    fun flushHours() {
        if (!resumeCoordinator.pageLoaded) return
        mainHandler.post {
            val view = webView ?: return@post
            view.evaluateJavascript(
                "window.__SANTA_FE_FLUSH_HOURS__ && window.__SANTA_FE_FLUSH_HOURS__()",
                null,
            )
        }
    }

    private fun deliverNativeResult(requestId: String, ok: Boolean, payload: String) {
        val idLiteral = JSONObject.quote(requestId)
        val okLiteral = if (ok) "true" else "false"
        val payloadLiteral = JSONObject.quote(payload)
        val schedulePermissionRetry = !ok && resumeCoordinator.consumeDeferredPermissionRetry()
        if (ok) {
            resumeCoordinator.onConnectSucceeded()
        }
        mainHandler.post {
            val view = webView ?: return@post
            view.evaluateJavascript(
                "window.__SANTA_FE_NATIVE_CALLBACK__ && window.__SANTA_FE_NATIVE_CALLBACK__($idLiteral, $okLiteral, $payloadLiteral)",
                null,
            )
            if (schedulePermissionRetry) {
                mainHandler.postDelayed({ resumeBridge() }, PERMISSION_RETRY_DELAY_MS)
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createWebView(
        context: Context,
        loader: WebViewAssetLoader,
        clearHttpCache: Boolean,
    ): WebView {
        if ((context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true)
        }
        return WebView(context).apply {
            setBackgroundColor(SplashAccentPalette.SPLASH_BACKGROUND_ARGB)
            overScrollMode = View.OVER_SCROLL_NEVER
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.cacheMode = WebSettings.LOAD_NO_CACHE
            settings.mediaPlaybackRequiresUserGesture = false
            settings.textZoom = 100
            settings.builtInZoomControls = false
            settings.displayZoomControls = false
            settings.setSupportZoom(false)
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            if (clearHttpCache) {
                clearCache(true)
            }
            webChromeClient = object : WebChromeClient() {
                override fun onProgressChanged(view: WebView?, newProgress: Int) {
                    val clamped = newProgress.coerceIn(0, 100)
                    if (clamped > loadProgress) {
                        loadProgress = clamped
                    }
                    startupListener?.onWebViewProgress(clamped)
                }
            }
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest,
                ): WebResourceResponse? {
                    val response = loader.shouldInterceptRequest(request.url) ?: return null
                    val headers = HashMap<String, String>(response.responseHeaders ?: emptyMap())
                    headers["Cache-Control"] = "no-store, no-cache, must-revalidate"
                    response.responseHeaders = headers
                    return response
                }

                override fun shouldOverrideUrlLoading(
                    view: WebView,
                    request: WebResourceRequest,
                ): Boolean {
                    return request.url.scheme != "https" || request.url.host != APP_ASSETS_HOST
                }

                override fun onPageFinished(view: WebView, url: String?) {
                    isPageFinished = true
                    startupListener?.onPageFinished()
                    deliverPendingTab()
                    deliverPendingPillMode()
                    deliverPendingGpsStatus()
                    deliverPendingCameraState()
                    if (resumeCoordinator.onPageLoaded()) {
                        resumeBridge()
                    }
                    syncBackgroundTickPump()
                }
            }
        }
    }

    private fun checkMainThread() {
        check(Looper.myLooper() == Looper.getMainLooper()) {
            "ObdSession must be accessed from the main thread"
        }
    }
}
