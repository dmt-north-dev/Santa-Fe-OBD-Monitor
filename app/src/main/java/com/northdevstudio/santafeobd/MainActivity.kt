package com.northdevstudio.santafeobd

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.hardware.usb.UsbManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import android.webkit.WebView
import android.widget.Toast
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class MainActivity : ComponentActivity() {

    private data class PendingTripSave(val fileName: String, val bytes: ByteArray)

    private lateinit var container: FrameLayout
    private var attachedWebView: WebView? = null
    private var splashOverlay: SplashOverlayView? = null

    @Volatile
    private var pendingTripSave: PendingTripSave? = null

    private val startupListener = object : ObdSession.StartupListener {
        override fun onWebViewProgress(percent: Int) {
            splashOverlay?.onWebViewProgress(percent)
        }

        override fun onPageFinished() {
            splashOverlay?.onPageFinished()
        }

        override fun onAppReady() {
            splashOverlay?.onAppReady()
        }

        override fun onAccentThemeChanged(themeId: String) {
            splashOverlay?.setAccentTheme(themeId)
        }
    }

    private val notificationPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { }

    private val locationPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) {
        ObdSession.onLocationPermissionChanged()
    }

    private val locationPermissionRequester: () -> Boolean = {
        if (isDestroyed || isFinishing) {
            false
        } else {
            runOnUiThread {
                if (!isDestroyed && !isFinishing) {
                    launchLocationPermissionFlow()
                }
            }
            true
        }
    }

    private val importCameraDbLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri != null) {
            ObdSession.importCameraDb(uri)
        }
    }

    private val cameraDbImporter: () -> Boolean = {
        if (isDestroyed || isFinishing) {
            false
        } else {
            runOnUiThread {
                if (!isDestroyed && !isFinishing) {
                    runCatching {
                        importCameraDbLauncher.launch(
                            arrayOf("application/json", "text/plain", "*/*"),
                        )
                    }
                }
            }
            true
        }
    }

    private val saveTripFileLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val pending = pendingTripSave
        pendingTripSave = null
        val uri = result.data?.data
        if (result.resultCode != RESULT_OK || pending == null || uri == null) {
            return@registerForActivityResult
        }
        lifecycleScope.launch(Dispatchers.IO) {
            val saved = runCatching {
                contentResolver.openOutputStream(uri, "wt")?.use { stream ->
                    stream.write(pending.bytes)
                    stream.flush()
                    true
                } ?: false
            }.getOrDefault(false)
            withContext(Dispatchers.Main) {
                val message = if (saved) {
                    "Файл сохранён: ${pending.fileName}"
                } else {
                    "Не удалось сохранить файл"
                }
                Toast.makeText(this@MainActivity, message, Toast.LENGTH_SHORT).show()
            }
        }
    }

    private val tripFileSaver: (String, String, ByteArray) -> Boolean = { fileName, mimeType, bytes ->
        if (isDestroyed) {
            false
        } else {
            runOnUiThread {
                if (!isDestroyed && !isFinishing) {
                    pendingTripSave = PendingTripSave(fileName, bytes)
                    val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = mimeType
                        putExtra(Intent.EXTRA_TITLE, fileName)
                    }
                    runCatching { saveTripFileLauncher.launch(intent) }
                        .onFailure { pendingTripSave = null }
                }
            }
            true
        }
    }

    // FYT head units (Teyes CC3) emit SCREEN_ON on ACC wake without recreating Activity
    private val screenOnReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == Intent.ACTION_SCREEN_ON) {
                ObdSession.resumeBridge()
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        enableEdgeToEdge()
        configureImmersiveMode()

        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    moveTaskToBack(true)
                }
            },
        )

        ContextCompat.registerReceiver(
            this,
            screenOnReceiver,
            IntentFilter(Intent.ACTION_SCREEN_ON),
            ContextCompat.RECEIVER_NOT_EXPORTED
        )

        // Mark UI visible before starting EngineHoursService or attaching WebView
        // so cold-start USB connects can show the Android permission prompt immediately.
        ObdSession.setUiVisible(true)
        ObdSession.tripFileSaver = tripFileSaver
        ObdSession.locationPermissionRequester = locationPermissionRequester
        ObdSession.cameraDbImporter = cameraDbImporter

        ContextCompat.startForegroundService(
            this,
            Intent(this, EngineHoursService::class.java),
        )

        container = FrameLayout(this).apply {
            setBackgroundColor(SplashAccentPalette.SPLASH_BACKGROUND_ARGB)
        }
        setContentView(container)
        attachSessionWebView()
        handleOpenTabIntent(intent)
        requestNotificationPermissionOnce()
    }

    override fun onStart() {
        super.onStart()
        ObdSession.setUiVisible(true)
        FloatingPillState.setAppInForeground(true)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (intent.action == UsbManager.ACTION_USB_DEVICE_ATTACHED) {
            ObdSession.setUiVisible(true)
        }
        handleOpenTabIntent(intent)
    }

    private fun handleOpenTabIntent(intent: Intent?) {
        val tab = intent?.getStringExtra(EXTRA_OPEN_TAB)?.trim().orEmpty()
        if (tab.isEmpty()) return
        intent?.removeExtra(EXTRA_OPEN_TAB)
        ObdSession.requestOpenTab(tab)
    }

    override fun onResume() {
        super.onResume()
        configureImmersiveMode()
        ObdSession.setUiVisible(true)
        ObdSession.onLocationPermissionChanged()
    }

    override fun onPause() {
        ObdSession.flushHours()
        if (isFinishing) {
            ObdSession.setUiVisible(false)
        }
        super.onPause()
    }

    override fun onStop() {
        FloatingPillState.setAppInForeground(false)
        ObdSession.flushHours()
        ObdSession.setUiVisible(false)
        super.onStop()
    }

    override fun onDestroy() {
        if (!isChangingConfigurations) {
            ObdSession.setUiVisible(false)
        }
        if (ObdSession.tripFileSaver === tripFileSaver) {
            ObdSession.tripFileSaver = null
        }
        if (ObdSession.locationPermissionRequester === locationPermissionRequester) {
            ObdSession.locationPermissionRequester = null
        }
        if (ObdSession.cameraDbImporter === cameraDbImporter) {
            ObdSession.cameraDbImporter = null
        }
        pendingTripSave = null
        runCatching { unregisterReceiver(screenOnReceiver) }
        if (ObdSession.startupListener === startupListener) {
            ObdSession.startupListener = null
        }
        splashOverlay = null
        val view = attachedWebView
        attachedWebView = null
        (view?.parent as? ViewGroup)?.removeView(view)
        super.onDestroy()
    }

    private fun attachSessionWebView() {
        val view = ObdSession.ensureStarted(applicationContext)
        (view.parent as? ViewGroup)?.removeView(view)
        container.removeAllViews()
        container.addView(
            view,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            ),
        )
        attachedWebView = view

        if (!ObdSession.isAppReady) {
            val savedAccent = ObdSession.loadSavedAccentTheme(this)
            val overlay = SplashOverlayView(
                context = this,
                initialAccentTheme = savedAccent,
                onFadeOutStart = { ObdSession.notifySplashDismissed() },
                onDismissed = {
                    if (ObdSession.startupListener === startupListener) {
                        ObdSession.startupListener = null
                    }
                    splashOverlay = null
                },
            )
            if (ObdSession.loadProgress > 0) {
                overlay.onWebViewProgress(ObdSession.loadProgress)
            }
            if (ObdSession.isPageFinished) {
                overlay.onPageFinished()
            }
            container.addView(
                overlay,
                FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT,
                ),
            )
            splashOverlay = overlay
            ObdSession.startupListener = startupListener
        }
    }

    private fun launchLocationPermissionFlow() {
        val hasFine = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.ACCESS_FINE_LOCATION,
        ) == PackageManager.PERMISSION_GRANTED
        if (hasFine) {
            ObdSession.onLocationPermissionChanged()
            return
        }
        val prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
        val alreadyRequested = prefs.getBoolean(KEY_LOCATION_REQUESTED, false)
        val canShowRationale =
            shouldShowRequestPermissionRationale(Manifest.permission.ACCESS_FINE_LOCATION) ||
                shouldShowRequestPermissionRationale(Manifest.permission.ACCESS_COARSE_LOCATION)
        if (alreadyRequested && !canShowRationale) {
            runCatching {
                startActivity(
                    Intent(
                        Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:$packageName"),
                    ),
                )
            }
            return
        }
        prefs.edit().putBoolean(KEY_LOCATION_REQUESTED, true).apply()
        locationPermissionLauncher.launch(
            arrayOf(
                Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.ACCESS_COARSE_LOCATION,
            ),
        )
    }

    private fun requestNotificationPermissionOnce() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        if (
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED
        ) {
            return
        }
        val prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
        if (prefs.getBoolean(KEY_NOTIFICATION_REQUESTED, false)) return
        prefs.edit().putBoolean(KEY_NOTIFICATION_REQUESTED, true).apply()
        notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
    }

    private fun configureImmersiveMode() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.systemBarsBehavior =
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        controller.hide(WindowInsetsCompat.Type.systemBars())
    }

    companion object {
        const val EXTRA_OPEN_TAB = "com.northdevstudio.santafeobd.EXTRA_OPEN_TAB"
        private const val PREFS_NAME = "santafe_obd_prefs"
        private const val KEY_NOTIFICATION_REQUESTED = "notification_permission_requested"
        private const val KEY_LOCATION_REQUESTED = "location_permission_requested"
    }
}
