package com.northdevstudio.santafeobd

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.graphics.PixelFormat
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.util.Log
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.roundToInt

class FloatingPillService : Service() {

    private var overlayView: FloatingPillView? = null
    private var layoutParams: WindowManager.LayoutParams? = null
    private var windowManager: WindowManager? = null
    private var overlayAttached = false
    private var dragging = false
    private var longPressTriggered = false
    private var pinching = false
    private var pinchGestureActive = false
    private var pinchEnlarged = false
    private var pinchStartSpan = 1f
    private var pinchStartSpanX = 1f
    private var pinchStartSpanY = 1f
    private var pinchStartScale = 1f
    private var pinchStartScaleX = 1f
    private var pinchStartScaleY = 1f
    private var lastAppliedOverlayKey = ""
    private var scaleAnchorPending = false
    private var lastLayoutWidth = 0
    private var lastLayoutHeight = 0
    private var touchDownRawX = 0f
    private var touchDownRawY = 0f
    private var touchStartX = 0
    private var touchStartY = 0
    private val dragThresholdPx by lazy { dp(10).toFloat() }
    private val touchHandler = Handler(Looper.getMainLooper())
    private val longPressRunnable = Runnable { handleLongPress() }
    private var appliedFgsType: Int = -1

    private val stateListener: () -> Unit = { applyState() }

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
        startInForeground(force = true)
        restorePersistedPayload()
        FloatingPillState.listener = stateListener
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startInForeground(force = true)
        val payload = FloatingPillState.current
        val keepAlive = FloatingPillFgsPolicy.shouldKeepServiceAlive(
            hasOverlayPermission = hasOverlayPermission(this),
            pillEnabled = payload.enabled,
            alertEscalationEnabled = payload.alertEscalationEnabled,
            infoBannerNotBlank = payload.infoBannerText.isNotBlank(),
            hasLocationPermission = hasLocationPermission(this),
            cameraLocationActive = FloatingPillState.cameraLocationActive,
            cameraAlertActive = FloatingPillState.effectiveCameraAlert.active,
        )
        if (!keepAlive) {
            removeOverlay()
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }
        applyState()
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        if (FloatingPillState.listener === stateListener) {
            FloatingPillState.listener = null
        }
        appliedFgsType = -1
        FloatingPillState.setCameraAlert(FloatingPillCameraAlert.INACTIVE)
        removeOverlay()
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        super.onDestroy()
    }

    private fun applyState() {
        val payload = FloatingPillState.current
        val permitted = hasOverlayPermission(this)
        val locationPermitted = hasLocationPermission(this)
        val keepAlive = FloatingPillFgsPolicy.shouldKeepServiceAlive(
            hasOverlayPermission = permitted,
            pillEnabled = payload.enabled,
            alertEscalationEnabled = payload.alertEscalationEnabled,
            infoBannerNotBlank = payload.infoBannerText.isNotBlank(),
            hasLocationPermission = locationPermitted,
            cameraLocationActive = FloatingPillState.cameraLocationActive,
            cameraAlertActive = FloatingPillState.effectiveCameraAlert.active,
        )
        if (!keepAlive) {
            removeOverlay()
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
            stopSelf()
            return
        }
        startInForeground(force = false)
        val cameraAlert = FloatingPillState.effectiveCameraAlert
        val alertActive = permitted && (hasAlert(payload) || cameraAlert.active)
        val bannerActive = permitted && payload.infoBannerText.isNotBlank()
        val regularVisible = permitted && payload.enabled &&
            (payload.visibility == "always" || !FloatingPillState.isAppInForeground)
        val shouldShow = alertActive || bannerActive || regularVisible
        if (!shouldShow) {
            overlayView?.setVisiblePill(false)
            return
        }
        val view = ensureOverlayView() ?: return
        val overlayKey = overlayLayoutKey(payload, cameraAlert)
        val layoutChanged = lastAppliedOverlayKey.isNotEmpty() && lastAppliedOverlayKey != overlayKey
        lastAppliedOverlayKey = overlayKey
        view.updateCameraAlert(cameraAlert)
        view.updatePayload(payload)
        view.setVisiblePill(true)
        if (!overlayAttached) {
            attachOverlay(view)
        } else if (layoutChanged) {
            view.post { clampAndPersist(false) }
        }
    }

    private fun overlayLayoutKey(
        payload: FloatingPillPayload,
        cameraAlert: FloatingPillCameraAlert,
    ): String = listOf(
        payload.sizeMode,
        payload.contentMode,
        payload.alertLevel,
        hasAlert(payload),
        payload.infoBannerText.isNotBlank(),
        cameraAlert.active,
        cameraAlert.overspeed,
        cameraAlert.speedLimitKmh,
        cameraAlert.currentSpeedKmh,
        cameraAlert.excessKmh,
        cameraAlert.distanceM,
        cameraAlert.zoneDistanceM,
        cameraAlert.isPassed,
        cameraAlert.hazardType,
        cameraAlert.hazardLabel,
    ).joinToString("|")

    private fun ensureOverlayView(): FloatingPillView? {
        overlayView?.let { return it }
        if (!hasOverlayPermission(this)) return null
        return runCatching {
            FloatingPillView(this).also { view ->
                val prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                view.setUserScale(prefs.getFloat(KEY_SCALE, 1f))
                view.setUserScaleX(prefs.getFloat(KEY_SCALE_X, 1f))
                view.setUserScaleY(prefs.getFloat(KEY_SCALE_Y, 1f))
                view.setOnTouchListener { v, event -> handleTouch(v, event) }
                overlayView = view
            }
        }.getOrNull()
    }

    private fun attachOverlay(view: FloatingPillView) {
        if (overlayAttached) return
        val wm = getSystemService(WindowManager::class.java) ?: return
        val params = buildLayoutParams()
        runCatching {
            wm.addView(view, params)
            windowManager = wm
            layoutParams = params
            overlayAttached = true
            view.post { clampAndPersist(false) }
        }.onFailure {
            overlayAttached = false
            overlayView = null
        }
    }

    private fun buildLayoutParams(): WindowManager.LayoutParams {
        val prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
        val metrics = resources.displayMetrics
        val defaultX = (metrics.widthPixels - dp(196)).coerceAtLeast(0)
        val defaultY = dp(96)
        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }
        return WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            type,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = prefs.getInt(KEY_X, defaultX)
            y = prefs.getInt(KEY_Y, defaultY)
        }
    }

    private fun handleTouch(view: View, event: MotionEvent): Boolean {
        val params = layoutParams ?: return false
        val wm = windowManager ?: return false
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                touchDownRawX = event.rawX
                touchDownRawY = event.rawY
                touchStartX = params.x
                touchStartY = params.y
                dragging = false
                longPressTriggered = false
                pinching = false
                pinchGestureActive = false
                view.alpha = 1f
                val current = FloatingPillState.current
                if (current.longPressCycleEnabled && !hasBlockingOverlay(current)) {
                    touchHandler.postDelayed(longPressRunnable, LONG_PRESS_DELAY_MS)
                }
                return true
            }
            MotionEvent.ACTION_POINTER_DOWN -> {
                touchHandler.removeCallbacks(longPressRunnable)
                if (longPressTriggered || event.pointerCount < 2) {
                    return true
                }
                dragging = false
                pinching = true
                pinchGestureActive = true
                val pill = view as? FloatingPillView
                pinchEnlarged = pill?.isEnlargedLayoutActive == true
                pinchStartSpan = pointerSpan(event).coerceAtLeast(1f)
                pinchStartSpanX = abs(event.getX(0) - event.getX(1))
                pinchStartSpanY = abs(event.getY(0) - event.getY(1))
                pinchStartScale = pill?.scaleFactor ?: 1f
                pinchStartScaleX = pill?.enlargedScaleX ?: 1f
                pinchStartScaleY = pill?.enlargedScaleY ?: 1f
                lastLayoutWidth = view.width
                lastLayoutHeight = view.height
                return true
            }
            MotionEvent.ACTION_MOVE -> {
                if (pinching && event.pointerCount >= 2) {
                    val pill = view as? FloatingPillView ?: return true
                    if (pinchEnlarged && pill.isEnlargedLayoutActive) {
                        val minSpanPx = dp(FloatingPillSizing.MIN_PINCH_AXIS_SPAN_DP).toFloat()
                        val spanX = abs(event.getX(0) - event.getX(1))
                        val spanY = abs(event.getY(0) - event.getY(1))
                        val targetX = FloatingPillSizing.pinchAxisScale(
                            pinchStartScaleX,
                            pinchStartSpanX,
                            spanX,
                            minSpanPx,
                        )
                        val targetY = FloatingPillSizing.pinchAxisScale(
                            pinchStartScaleY,
                            pinchStartSpanY,
                            spanY,
                            minSpanPx,
                        )
                        applyPillScaleEnlarged(pill, targetX, targetY)
                    } else {
                        val target = (pinchStartScale * pointerSpan(event) / pinchStartSpan)
                            .coerceIn(FloatingPillSizing.MIN_COMPACT_SCALE, FloatingPillSizing.MAX_COMPACT_SCALE)
                        applyPillScale(pill, target)
                    }
                    return true
                }
                if (pinchGestureActive) {
                    return true
                }
                if (longPressTriggered) {
                    return true
                }
                val dx = event.rawX - touchDownRawX
                val dy = event.rawY - touchDownRawY
                if (!dragging && hypot(dx.toDouble(), dy.toDouble()) > dragThresholdPx) {
                    touchHandler.removeCallbacks(longPressRunnable)
                    dragging = true
                }
                if (dragging) {
                    val metrics = resources.displayMetrics
                    val maxX = (metrics.widthPixels - view.width).coerceAtLeast(0)
                    val maxY = (metrics.heightPixels - view.height).coerceAtLeast(0)
                    params.x = (touchStartX + dx).roundToInt().coerceIn(0, maxX)
                    params.y = (touchStartY + dy).roundToInt().coerceIn(0, maxY)
                    view.alpha = 0.94f
                    runCatching { wm.updateViewLayout(view, params) }
                }
                return true
            }
            MotionEvent.ACTION_POINTER_UP -> {
                touchHandler.removeCallbacks(longPressRunnable)
                pinching = false
                return true
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                touchHandler.removeCallbacks(longPressRunnable)
                val wasDragging = dragging
                val wasLongPress = longPressTriggered
                val wasPinchGesture = pinchGestureActive
                dragging = false
                longPressTriggered = false
                pinching = false
                pinchGestureActive = false
                view.alpha = 1f
                if (wasLongPress) {
                    return true
                }
                if (wasPinchGesture) {
                    (view as? FloatingPillView)?.let { pill ->
                        persistScales(pill)
                    }
                    view.post { clampAndPersist(true) }
                    return true
                }
                if (wasDragging) {
                    persistPosition(params.x, params.y)
                } else if (event.actionMasked == MotionEvent.ACTION_UP) {
                    if (dismissCameraAlertOnTap()) {
                        view.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
                    } else {
                        view.performClick()
                        openMainActivity()
                    }
                }
                return true
            }
        }
        return false
    }

    private fun pointerSpan(event: MotionEvent): Float =
        hypot(
            (event.getX(0) - event.getX(1)).toDouble(),
            (event.getY(0) - event.getY(1)).toDouble(),
        ).toFloat()

    private fun applyPillScale(view: FloatingPillView, targetScale: Float) {
        if (abs(targetScale - view.scaleFactor) < 0.001f) return
        view.setUserScale(targetScale)
        scheduleScaleAnchor(view)
    }

    private fun applyPillScaleEnlarged(view: FloatingPillView, targetX: Float, targetY: Float) {
        val clampedX = FloatingPillSizing.clampEnlargedScale(targetX)
        val clampedY = FloatingPillSizing.clampEnlargedScale(targetY)
        if (abs(clampedX - view.enlargedScaleX) < 0.001f &&
            abs(clampedY - view.enlargedScaleY) < 0.001f
        ) {
            return
        }
        view.setUserScaleX(clampedX)
        view.setUserScaleY(clampedY)
        scheduleScaleAnchor(view)
    }

    private fun scheduleScaleAnchor(view: FloatingPillView) {
        if (scaleAnchorPending) return
        scaleAnchorPending = true
        view.post {
            scaleAnchorPending = false
            val params = layoutParams ?: return@post
            val wm = windowManager ?: return@post
            val newWidth = view.width
            val newHeight = view.height
            if (newWidth <= 0 || newHeight <= 0) return@post
            val hadBaseline = lastLayoutWidth > 0 && lastLayoutHeight > 0
            val deltaWidth = newWidth - lastLayoutWidth
            val deltaHeight = newHeight - lastLayoutHeight
            lastLayoutWidth = newWidth
            lastLayoutHeight = newHeight
            if (!hadBaseline || (deltaWidth == 0 && deltaHeight == 0)) return@post
            val metrics = resources.displayMetrics
            val maxX = (metrics.widthPixels - newWidth).coerceAtLeast(0)
            val maxY = (metrics.heightPixels - newHeight).coerceAtLeast(0)
            params.x = (params.x - deltaWidth / 2).coerceIn(0, maxX)
            params.y = (params.y - deltaHeight / 2).coerceIn(0, maxY)
            runCatching { wm.updateViewLayout(view, params) }
        }
    }

    private fun handleLongPress() {
        val view = overlayView ?: return
        val current = FloatingPillState.current
        if (!current.longPressCycleEnabled || hasBlockingOverlay(current)) return
        longPressTriggered = true
        dragging = false
        runCatching { view.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS) }
        val nextMode = nextContentMode(current.contentMode)
        FloatingPillState.updatePayload(current.copy(contentMode = nextMode))
        overlayView?.playModeSwitchPulse()
        ObdSession.notifyPillModeChanged(nextMode)
    }

    private fun clampAndPersist(save: Boolean) {
        val view = overlayView ?: return
        val params = layoutParams ?: return
        val wm = windowManager ?: return
        val metrics = resources.displayMetrics
        val maxX = (metrics.widthPixels - view.width).coerceAtLeast(0)
        val maxY = (metrics.heightPixels - view.height).coerceAtLeast(0)
        val clampedX = params.x.coerceIn(0, maxX)
        val clampedY = params.y.coerceIn(0, maxY)
        if (clampedX != params.x || clampedY != params.y) {
            params.x = clampedX
            params.y = clampedY
            runCatching { wm.updateViewLayout(view, params) }
        }
        if (save) {
            persistPosition(params.x, params.y)
        }
    }

    private fun persistPosition(x: Int, y: Int) {
        runCatching {
            getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                .edit()
                .putInt(KEY_X, x)
                .putInt(KEY_Y, y)
                .apply()
        }
    }

    private fun persistScales(view: FloatingPillView) {
        runCatching {
            getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                .edit()
                .putFloat(KEY_SCALE, view.scaleFactor)
                .putFloat(KEY_SCALE_X, view.enlargedScaleX)
                .putFloat(KEY_SCALE_Y, view.enlargedScaleY)
                .apply()
        }
    }

    private fun removeOverlay() {
        touchHandler.removeCallbacks(longPressRunnable)
        longPressTriggered = false
        dragging = false
        pinching = false
        pinchEnlarged = false
        pinchGestureActive = false
        scaleAnchorPending = false
        lastAppliedOverlayKey = ""
        lastLayoutWidth = 0
        lastLayoutHeight = 0
        val view = overlayView
        val wm = windowManager
        if (view != null) {
            view.stopPulse()
        }
        if (view != null && overlayAttached && wm != null) {
            runCatching { wm.removeView(view) }
        }
        overlayAttached = false
        overlayView = null
        layoutParams = null
        windowManager = null
    }

    private fun dismissCameraAlertOnTap(): Boolean {
        val current = FloatingPillState.current
        if (hasAlert(current)) return false
        if (!FloatingPillState.effectiveCameraAlert.active) return false
        return FloatingPillState.dismissCameraAlert()
    }

    private fun openMainActivity() {
        runCatching {
            val current = FloatingPillState.current
            val intent = Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_SINGLE_TOP or
                    Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
                val targetTab = resolveTapTab(current)
                if (targetTab.isNotEmpty()) {
                    putExtra(MainActivity.EXTRA_OPEN_TAB, targetTab)
                }
            }
            startActivity(intent)
        }
    }

    private fun resolveTapTab(payload: FloatingPillPayload): String {
        if (hasAlert(payload) && payload.alertTargetTab.isNotBlank()) {
            return payload.alertTargetTab
        }
        return when (payload.contentMode) {
            "temps" ->
                if (payload.isEcuLive && payload.atfTempC != null) TAB_TRANSMISSION else TAB_ENGINE
            "mix" -> TAB_CUSTOM
            else -> TAB_HOURS
        }
    }

    private fun startInForeground(force: Boolean) {
        val locationPermitted = hasLocationPermission(this)
        val wantsLocation = locationPermitted && FloatingPillState.cameraLocationActive
        val targetType = FloatingPillFgsPolicy.resolveForegroundServiceType(
            sdkInt = Build.VERSION.SDK_INT,
            hasLocationPermission = locationPermitted,
            cameraLocationActive = FloatingPillState.cameraLocationActive,
        )
        if (!force && targetType == appliedFgsType) {
            return
        }
        try {
            ServiceCompat.startForeground(
                this,
                NOTIFICATION_ID,
                buildNotification(locationActive = wantsLocation),
                targetType,
            )
            appliedFgsType = targetType
        } catch (error: RuntimeException) {
            // Android 14+ may reject upgrading to location FGS while app is not in an eligible state.
            // Fall back safely to base specialUse/none so the overlay service never crashes.
            if (wantsLocation) {
                Log.w(TAG, "Unable to attach location FGS type, falling back to base type", error)
                val fallbackType = FloatingPillFgsPolicy.resolveForegroundServiceType(
                    sdkInt = Build.VERSION.SDK_INT,
                    hasLocationPermission = false,
                    cameraLocationActive = false,
                )
                ServiceCompat.startForeground(
                    this,
                    NOTIFICATION_ID,
                    buildNotification(locationActive = false),
                    fallbackType,
                )
                appliedFgsType = fallbackType
            } else {
                throw error
            }
        }
    }

    private fun createNotificationChannel() {
        val manager = getSystemService(NotificationManager::class.java) ?: return
        val channel = NotificationChannel(
            CHANNEL_ID,
            "Плавающая пилюля моточасов",
            NotificationManager.IMPORTANCE_LOW,
        ).apply {
            description = "Тихий фоновый учёт моточасов и показ пилюли поверх других окон"
            setSound(null, null)
            enableVibration(false)
            setShowBadge(false)
        }
        manager.createNotificationChannel(channel)
    }

    private fun buildNotification(locationActive: Boolean): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                Intent.FLAG_ACTIVITY_SINGLE_TOP or
                Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
        }
        val contentIntent = PendingIntent.getActivity(
            this,
            1,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val title = if (locationActive) {
            "Santa Fe OBD · Моточасы и GPS-камеры"
        } else {
            "Santa Fe OBD · Учёт моточасов в фоне"
        }
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_hours)
            .setContentTitle(title)
            .setContentIntent(contentIntent)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .build()
    }

    private fun restorePersistedPayload() {
        runCatching {
            val raw = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                .getString(KEY_PAYLOAD, null) ?: return
            val parsed = FloatingPillPayload.parse(raw)?.sanitizeForRestore() ?: return
            if (FloatingPillState.current == FloatingPillPayload()) {
                FloatingPillState.updatePayload(parsed)
            }
        }
    }

    private fun dp(value: Int): Int =
        (value * resources.displayMetrics.density).roundToInt()

    companion object {
        private const val TAG = "FloatingPillService"
        private const val CHANNEL_ID = "floating_pill_overlay"
        private const val NOTIFICATION_ID = 1002
        private const val PREFS_NAME = "floating_pill_prefs"
        private const val KEY_X = "x"
        private const val KEY_Y = "y"
        private const val KEY_SCALE = "scale"
        private const val KEY_SCALE_X = "scale_x"
        private const val KEY_SCALE_Y = "scale_y"
        private const val KEY_PAYLOAD = "payload"
        private const val LONG_PRESS_DELAY_MS = 550L
        private const val TAB_HOURS = "hours"
        private const val TAB_ENGINE = "engine"
        private const val TAB_TRANSMISSION = "transmission"
        private const val TAB_CUSTOM = "custom"
        private val CONTENT_MODE_ORDER = listOf("hours", "temps", "mix")

        private val mainHandler = Handler(Looper.getMainLooper())

        private fun hasAlert(payload: FloatingPillPayload): Boolean =
            payload.alertEscalationEnabled && payload.alertLevel != "none"

        private fun hasBlockingOverlay(payload: FloatingPillPayload): Boolean =
            hasAlert(payload) ||
                payload.infoBannerText.isNotBlank() ||
                FloatingPillState.effectiveCameraAlert.active

        private fun nextContentMode(current: String): String {
            val index = CONTENT_MODE_ORDER.indexOf(current)
            return CONTENT_MODE_ORDER[(index + 1) % CONTENT_MODE_ORDER.size]
        }

        fun hasOverlayPermission(context: Context): Boolean {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true
            return runCatching { Settings.canDrawOverlays(context) }.getOrDefault(false)
        }

        fun hasLocationPermission(context: Context): Boolean {
            val app = context.applicationContext
            return ContextCompat.checkSelfPermission(
                app,
                Manifest.permission.ACCESS_FINE_LOCATION,
            ) == PackageManager.PERMISSION_GRANTED ||
                ContextCompat.checkSelfPermission(
                    app,
                    Manifest.permission.ACCESS_COARSE_LOCATION,
                ) == PackageManager.PERMISSION_GRANTED
        }

        fun openOverlayPermissionSettings(context: Context) {
            mainHandler.post {
                runCatching {
                    val app = context.applicationContext
                    val intent = Intent(
                        Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                        Uri.parse("package:${app.packageName}"),
                    ).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    app.startActivity(intent)
                }
            }
        }

        fun syncCameraLocationState(
            context: Context,
            active: Boolean,
            allowStartService: Boolean,
        ) {
            mainHandler.post {
                runCatching {
                    val app = context.applicationContext
                    val locationPermitted = hasLocationPermission(app)
                    val effectiveActive = active && locationPermitted
                    // Do not arm location FGS while booting headless in background; wait until UI is foreground.
                    if (effectiveActive && !allowStartService && !FloatingPillState.cameraLocationActive) {
                        return@runCatching
                    }
                    FloatingPillState.setCameraLocationActive(effectiveActive)
                    val payload = FloatingPillState.current
                    val keepAlive = FloatingPillFgsPolicy.shouldKeepServiceAlive(
                        hasOverlayPermission = hasOverlayPermission(app),
                        pillEnabled = payload.enabled,
                        alertEscalationEnabled = payload.alertEscalationEnabled,
                        infoBannerNotBlank = payload.infoBannerText.isNotBlank(),
                        hasLocationPermission = locationPermitted,
                        cameraLocationActive = effectiveActive,
                        cameraAlertActive = FloatingPillState.effectiveCameraAlert.active,
                    )
                    if (keepAlive) {
                        if (allowStartService) {
                            ContextCompat.startForegroundService(
                                app,
                                Intent(app, FloatingPillService::class.java),
                            )
                        }
                    } else {
                        app.stopService(Intent(app, FloatingPillService::class.java))
                    }
                }
            }
        }

        fun updateFromWeb(context: Context, payloadJson: String) {
            val parsed = FloatingPillPayload.parse(payloadJson) ?: return
            mainHandler.post {
                runCatching {
                    val app = context.applicationContext
                    FloatingPillState.updatePayload(parsed)
                    app.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                        .edit()
                        .putString(KEY_PAYLOAD, payloadJson)
                        .apply()
                    val cameraAlertActive = FloatingPillState.effectiveCameraAlert.active
                    val overlayNeeded = hasOverlayPermission(app) &&
                        (parsed.enabled || parsed.alertEscalationEnabled ||
                            parsed.infoBannerText.isNotBlank() || cameraAlertActive)
                    val keepAlive = FloatingPillFgsPolicy.shouldKeepServiceAlive(
                        hasOverlayPermission = hasOverlayPermission(app),
                        pillEnabled = parsed.enabled,
                        alertEscalationEnabled = parsed.alertEscalationEnabled,
                        infoBannerNotBlank = parsed.infoBannerText.isNotBlank(),
                        hasLocationPermission = hasLocationPermission(app),
                        cameraLocationActive = FloatingPillState.cameraLocationActive,
                        cameraAlertActive = cameraAlertActive,
                    )
                    if (keepAlive) {
                        if (
                            FloatingPillFgsPolicy.shouldStartServiceOnWebUpdate(
                                serviceRunning = FloatingPillState.listener != null,
                                keepAlive = keepAlive,
                                overlayNeeded = overlayNeeded,
                                isAppInForeground = FloatingPillState.isAppInForeground,
                            )
                        ) {
                            ContextCompat.startForegroundService(
                                app,
                                Intent(app, FloatingPillService::class.java),
                            )
                        }
                    } else {
                        app.stopService(Intent(app, FloatingPillService::class.java))
                    }
                }
            }
        }
    }
}
