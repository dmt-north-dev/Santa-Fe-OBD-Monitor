package com.northdevstudio.santafeobd

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue
import android.view.View
import android.view.animation.AccelerateDecelerateInterpolator
import androidx.core.content.ContextCompat
import java.util.Locale
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

class FloatingPillView(context: Context) : View(context) {
    private fun sp(value: Float): Float =
        TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, value, resources.displayMetrics)

    private val backgroundDrawable = GradientDrawable()
    private val hoursPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = Typeface.create("sans-serif", Typeface.BOLD)
        fontFeatureSettings = "tnum"
        textSize = sp(18f)
    }
    private val unitPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = Typeface.create("sans-serif", Typeface.BOLD)
        fontFeatureSettings = "tnum"
        textSize = sp(12f)
    }
    private val limitPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = Typeface.create("sans-serif", Typeface.BOLD)
        fontFeatureSettings = "tnum"
        textSize = sp(11.5f)
    }
    private val labelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = Typeface.create("sans-serif", Typeface.BOLD)
        letterSpacing = 0.03f
        textSize = sp(11f)
    }
    private val tempValuePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = Typeface.create("sans-serif", Typeface.BOLD)
        fontFeatureSettings = "tnum"
        textSize = sp(18f)
    }
    private val mixValuePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = Typeface.create("sans-serif", Typeface.BOLD)
        fontFeatureSettings = "tnum"
        textSize = sp(16.5f)
    }
    private val mixUnitPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = Typeface.create("sans-serif", Typeface.BOLD)
        fontFeatureSettings = "tnum"
        textSize = sp(11f)
    }
    private val dividerPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val alertLabelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = Typeface.create("sans-serif", Typeface.BOLD)
        letterSpacing = 0.01f
        textSize = sp(15.5f)
    }
    private val alertTagPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
        letterSpacing = 0.06f
        textSize = sp(10f)
    }
    private val bannerPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = Typeface.create("sans-serif", Typeface.BOLD)
        fontFeatureSettings = "tnum"
        textSize = sp(15.5f)
    }
    private val tagBgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.argb(61, 0, 0, 0)
    }
    private val cameraSpeedPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = Typeface.create("sans-serif", Typeface.BOLD)
        fontFeatureSettings = "tnum"
        textSize = sp(17.5f)
    }
    private val cameraUnitPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = Typeface.create("sans-serif", Typeface.BOLD)
        textSize = sp(10.5f)
    }
    private val cameraExcessPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
        fontFeatureSettings = "tnum"
        letterSpacing = 0.02f
        textSize = sp(11.5f)
    }
    private val cameraDistancePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = Typeface.create("sans-serif", Typeface.BOLD)
        fontFeatureSettings = "tnum"
        textAlign = Paint.Align.CENTER
        letterSpacing = 0.01f
        textSize = sp(12f)
    }
    private val hazardLabelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = Typeface.create("sans-serif", Typeface.BOLD)
        letterSpacing = 0.01f
        textSize = sp(14.5f)
    }
    private val hazardDistancePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
        fontFeatureSettings = "tnum"
        textSize = sp(14.5f)
    }
    private val hazardCaptionPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = Typeface.create("sans-serif", Typeface.BOLD)
        fontFeatureSettings = "tnum"
        textAlign = Paint.Align.CENTER
        letterSpacing = 0.01f
        textSize = sp(12f)
    }
    private val cameraSignRingPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        color = COLOR_SIGN_RING
    }
    private val cameraSignFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = Color.WHITE
    }
    private val cameraSignTextPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = Typeface.create("sans-serif", Typeface.BOLD)
        textAlign = Paint.Align.CENTER
        textSize = sp(13f)
        color = COLOR_SIGN_TEXT
    }
    private val hazardSignDrawer = HazardSignDrawer(context)
    private val hazardDividerPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val dotPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val trackPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val oilIcon = ContextCompat.getDrawable(context, R.drawable.ic_pill_oil)?.mutate()
    private val warnIcon = ContextCompat.getDrawable(context, R.drawable.ic_pill_warn)?.mutate()
    private val critIcon = ContextCompat.getDrawable(context, R.drawable.ic_pill_crit)?.mutate()
    private val checkIcon = ContextCompat.getDrawable(context, R.drawable.ic_pill_check)?.mutate()
    private val rect = RectF()

    private var payload = FloatingPillPayload()
    private var cameraAlert = FloatingPillCameraAlert()
    private var pulseAnimator: ValueAnimator? = null
    private var pulseFactor = 0f
    private var bounceAnimator: ValueAnimator? = null
    private var bounceScale = 1f
    private var userScale = 1f
    private var userScaleX = 1f
    private var userScaleY = 1f
    private var baseContentWidth = 0
    private var baseContentHeight = 0
    private var currentStyle = "dark"
    private var primaryTextColor = COLOR_DARK_TEXT
    private var mutedTextColor = COLOR_DARK_TEXT

    private val minWidthPx = dp(168)
    private val heightPx = dp(48)
    private val enlargedWidthPx = dp(232)
    private val enlargedHeightPx = dp(88)
    private val enlargedCornerRadiusPx = dp(20).toFloat()
    private val paddingLeftPx = dp(12)
    private val paddingRightPx = dp(15)
    private val gapPx = dp(8)
    private val dotSizePx = dp(8)
    private val iconSizePx = dp(17)
    private val alertIconSizePx = dp(18)
    private val enlargedAlertIconSizePx = dp(22)
    private val hazardSignSlotWidthPx = dp(48)
    private val hazardSignSlotHeightPx = dp(34)
    private val hazardDividerGapPx = dp(7)
    private val hazardDividerHeightPx = dp(16)
    private val cameraSignSizePx = dp(30)
    private val enlargedCameraSignSizePx = dp(34)
    private val tagHeightPx = dp(20)
    private val enlargedTagHeightPx = dp(24)
    private val tagPadPx = dp(7)
    private val enlargedTagPadPx = dp(9)
    private val trackInsetPx = dp(16)
    private val trackBottomPx = dp(4)
    private val trackHeightPx = dp(3)
    private val labelGapPx = dp(4)
    private val pairGapPx = dp(8)
    private val dividerWidthPx = dp(1).coerceAtLeast(1)
    private val dividerHeightPx = dp(18)

    init {
        background = backgroundDrawable
        elevation = dp(8).toFloat()
        contentDescription = "Плавающая пилюля моточасов"
        isClickable = true
        isFocusable = true
        configureTheme()
    }

    val scaleFactor: Float
        get() = userScale

    val enlargedScaleX: Float
        get() = userScaleX

    val enlargedScaleY: Float
        get() = userScaleY

    val isEnlargedLayoutActive: Boolean
        get() = isEnlargedActive()

    fun setUserScale(scale: Float) {
        val clamped = FloatingPillSizing.clampCompactScale(scale)
        if (abs(clamped - userScale) < 0.001f) return
        userScale = clamped
        updateCornerRadius()
        requestLayout()
        invalidate()
    }

    fun setUserScaleX(scale: Float) {
        val clamped = FloatingPillSizing.clampEnlargedScale(scale)
        if (abs(clamped - userScaleX) < 0.001f) return
        userScaleX = clamped
        updateCornerRadius()
        requestLayout()
        invalidate()
    }

    fun setUserScaleY(scale: Float) {
        val clamped = FloatingPillSizing.clampEnlargedScale(scale)
        if (abs(clamped - userScaleY) < 0.001f) return
        userScaleY = clamped
        updateCornerRadius()
        requestLayout()
        invalidate()
    }

    private fun isEnlargedActive(): Boolean =
        FloatingPillSizing.usesEnlargedLayout(payload.sizeMode)

    private val effectiveScale: Float
        get() = userScale * bounceScale

    private val effectiveScaleX: Float
        get() = (if (isEnlargedActive()) userScaleX else userScale) * bounceScale

    private val effectiveScaleY: Float
        get() = (if (isEnlargedActive()) userScaleY else userScale) * bounceScale

    private fun resolvedCornerRadius(): Float =
        if (isEnlargedActive()) {
            enlargedCornerRadiusPx * min(effectiveScaleX, effectiveScaleY)
        } else {
            heightPx * effectiveScale / 2f
        }

    private fun updateCornerRadius() {
        backgroundDrawable.cornerRadius = resolvedCornerRadius()
    }

    fun updatePayload(next: FloatingPillPayload) {
        if (next == payload) return
        val hadBanner = isReadyBanner()
        payload = next
        configureTheme()
        contentDescription = buildContentDescription()
        syncPulse()
        requestLayout()
        invalidate()
        if (!hadBanner && isReadyBanner() && visibility == View.VISIBLE) {
            playModeSwitchPulse()
        }
    }

    fun updateCameraAlert(next: FloatingPillCameraAlert) {
        if (next == cameraAlert) return
        val wasActive = cameraAlert.active
        cameraAlert = next
        configureTheme()
        contentDescription = buildContentDescription()
        syncPulse()
        requestLayout()
        invalidate()
        if (!wasActive && next.active && visibility == View.VISIBLE) {
            playModeSwitchPulse()
        }
    }

    fun setVisiblePill(visible: Boolean) {
        if (!visible) {
            stopPulse()
            stopBounce()
            if (visibility != View.GONE) visibility = View.GONE
            return
        }
        if (visibility != View.VISIBLE) visibility = View.VISIBLE
        syncPulse()
    }

    fun stopPulse() {
        val animator = pulseAnimator
        pulseAnimator = null
        animator?.cancel()
        if (pulseFactor != 0f || animator != null) {
            pulseFactor = 0f
            configureTheme()
            invalidate()
        }
    }

    /** Brief scale impulse (0.94 -> 1.04 -> 1.0) confirming a long-press content-mode switch. */
    fun playModeSwitchPulse() {
        bounceAnimator?.cancel()
        bounceScale = 0.94f
        updateCornerRadius()
        requestLayout()
        invalidate()
        val animator = ValueAnimator.ofFloat(0.94f, 1.04f, 1f).apply {
            duration = BOUNCE_DURATION_MS
            interpolator = AccelerateDecelerateInterpolator()
            addUpdateListener { animation ->
                bounceScale = animation.animatedValue as Float
                updateCornerRadius()
                requestLayout()
                invalidate()
            }
            addListener(object : AnimatorListenerAdapter() {
                override fun onAnimationEnd(animation: Animator) {
                    if (bounceAnimator === animation) bounceAnimator = null
                    bounceScale = 1f
                    updateCornerRadius()
                    requestLayout()
                    invalidate()
                }
            })
        }
        bounceAnimator = animator
        animator.start()
    }

    private fun stopBounce() {
        val animator = bounceAnimator
        bounceAnimator = null
        animator?.cancel()
        if (bounceScale != 1f || animator != null) {
            bounceScale = 1f
            updateCornerRadius()
            requestLayout()
            invalidate()
        }
    }

    private fun activeAlertLevel(): String? {
        if (!payload.alertEscalationEnabled) return null
        return payload.alertLevel.takeIf { it == "warn" || it == "crit" }
    }

    private fun bannerText(): String = payload.infoBannerText.trim()

    private fun isReadyBanner(): Boolean =
        activeAlertLevel() == null && !cameraAlert.active && bannerText().isNotEmpty()

    private fun contentMode(): String = when (payload.contentMode) {
        "temps", "mix" -> payload.contentMode
        else -> "hours"
    }

    private fun effectiveCoolant(): Double? =
        if (payload.isEcuLive) payload.coolantTempC else null

    private fun effectiveAtf(): Double? =
        if (payload.isEcuLive) payload.atfTempC else null

    private fun formatTemp(celsius: Double?): String {
        if (celsius == null) return "\u2014"
        val rounded = celsius.roundToInt()
        return if (rounded < 0) "\u2212${abs(rounded)}°" else "$rounded°"
    }

    private fun tempDescription(celsius: Double?): String {
        if (celsius == null) return "нет данных"
        return "${celsius.roundToInt()} градусов"
    }

    private fun tempColor(celsius: Double?, isAtf: Boolean): Int {
        if (currentStyle == "accent") return payload.accentOnSolidHex
        if (celsius == null) return mutedTextColor
        val light = currentStyle == "light"
        if (celsius < COLD_ZONE_C) {
            return if (light) COLOR_COLD_LIGHT else COLOR_COLD_DARK
        }
        val hotThreshold = if (isAtf) ATF_HOT_ZONE_C else COOLANT_HOT_ZONE_C
        if (celsius >= hotThreshold) {
            return if (light) COLOR_HOT_LIGHT else COLOR_HOT_DARK
        }
        return if (light) COLOR_OK_LIGHT else COLOR_OK_DARK
    }

    private fun resourceDotColor(): Int = when {
        payload.resourceStatus == "crit" -> COLOR_CRIT_DOT
        payload.resourceStatus == "warn" -> COLOR_WARN_DOT
        payload.recording -> COLOR_OK_DARK
        else -> COLOR_IDLE_DOT
    }

    private fun liveDotColor(): Int {
        if (!payload.isEcuLive) return COLOR_IDLE_DOT
        val coolant = payload.coolantTempC
        val atf = payload.atfTempC
        if (coolant != null && coolant < COLD_ZONE_C) return COLOR_COLD_DARK
        if ((coolant != null && coolant >= COOLANT_HOT_ZONE_C) ||
            (atf != null && atf >= ATF_HOT_ZONE_C)
        ) {
            return COLOR_WARN_DOT
        }
        return COLOR_OK_DARK
    }

    private fun buildContentDescription(): String {
        val level = activeAlertLevel()
        if (level != null) {
            val label = alertLabelText(level)
            return if (level == "crit") "Критическая тревога: $label" else "Предупреждение: $label"
        }
        if (cameraAlert.active) {
            if (cameraAlert.isHazard) {
                val distance = FloatingPillCameraAlert.formatHazardDistanceLabel(
                    cameraAlert.distanceM,
                    cameraAlert.isPassed,
                )
                val distancePart = if (distance.isNotEmpty()) ", $distance" else ""
                return if (cameraAlert.overspeed) {
                    "Превышение у опасности: ${cameraAlert.hazardLabel}, " +
                        "превышение ${cameraAlert.excessKmh} км/ч$distancePart"
                } else {
                    "Опасность: ${cameraAlert.hazardLabel}$distancePart"
                }
            }
            val limit = cameraAlert.speedLimitKmh?.let { "$it км/ч" } ?: "неизвестно"
            val speed = cameraAlert.currentSpeedKmh?.let { ", скорость $it км/ч" } ?: ""
            val distance = FloatingPillCameraAlert.formatDistanceLabel(
                cameraAlert.distanceM,
                cameraAlert.isPassed,
            )
            val distancePart = if (distance.isNotEmpty()) ", $distance" else ""
            return if (cameraAlert.overspeed) {
                "Превышение в зоне камеры: ограничение $limit$speed, превышение ${cameraAlert.excessKmh} км/ч$distancePart"
            } else {
                "Зона камеры: ограничение $limit$speed$distancePart"
            }
        }
        if (isReadyBanner()) return bannerText()
        val coolant = effectiveCoolant()
        val atf = effectiveAtf()
        return when (contentMode()) {
            "temps" ->
                "ОЖ ${tempDescription(coolant)}, АКПП ${tempDescription(atf)}"
            "mix" -> String.format(
                Locale.US,
                "Моточасы %.1f, ОЖ %s, АКПП %s",
                payload.hours,
                tempDescription(coolant),
                tempDescription(atf),
            )
            else -> String.format(
                Locale.US,
                "Моточасы %.1f из %.0f, %s",
                payload.hours,
                payload.limit,
                statusDescription(),
            )
        }
    }

    private fun alertLabelText(level: String): String {
        val raw = payload.alertLabel.trim()
        if (raw.isNotEmpty()) return raw
        return if (level == "crit") "КРИТИЧЕСКАЯ ТРЕВОГА" else "ВНИМАНИЕ"
    }

    private fun alertTagText(): String {
        val caption = payload.alertTabCaption.trim()
        if (caption.isEmpty()) return ""
        return "${caption.uppercase(Locale.getDefault())} ▸"
    }

    private fun statusDescription(): String = when {
        payload.resourceStatus == "crit" -> "ресурс выработан"
        payload.resourceStatus == "warn" -> "ресурс менее 15 процентов"
        payload.recording -> "учёт активен"
        else -> "учёт на паузе"
    }

    private fun syncPulse() {
        val level = activeAlertLevel()
        val shouldPulse = visibility == View.VISIBLE && isAttachedToWindow &&
            (level == "crit" ||
                (level == null && cameraAlert.active && cameraAlert.overspeed && !cameraAlert.isHazard))
        if (!shouldPulse) {
            if (pulseAnimator != null) stopPulse()
            return
        }
        if (pulseAnimator?.isRunning == true) return
        val animator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = PULSE_DURATION_MS
            repeatCount = ValueAnimator.INFINITE
            repeatMode = ValueAnimator.REVERSE
            interpolator = AccelerateDecelerateInterpolator()
            addUpdateListener { animation ->
                pulseFactor = animation.animatedValue as Float
                applyAppearance()
                invalidate()
            }
            addListener(object : AnimatorListenerAdapter() {
                override fun onAnimationCancel(animation: Animator) {
                    pulseFactor = 0f
                }
            })
        }
        pulseAnimator = animator
        animator.start()
    }

    private fun applyAppearance() {
        val level = activeAlertLevel()
        if (level != null) {
            val bgColor: Int
            val borderColor: Int
            val textColor: Int
            val icon: Drawable?
            when (level) {
                "crit" -> {
                    bgColor = Color.parseColor("#DC1E46")
                    val base = Color.parseColor("#FECDD3")
                    val alpha = (255f * (0.5f + 0.5f * pulseFactor)).roundToInt().coerceIn(0, 255)
                    borderColor = Color.argb(alpha, Color.red(base), Color.green(base), Color.blue(base))
                    textColor = Color.WHITE
                    icon = critIcon
                }
                else -> {
                    bgColor = Color.parseColor("#5C2806")
                    borderColor = Color.parseColor("#F59E0B")
                    textColor = Color.parseColor("#FEF3C7")
                    icon = warnIcon
                }
            }
            backgroundDrawable.apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = resolvedCornerRadius()
                setColors(FloatingPillBackground.solidColors(bgColor))
                setStroke(dp(2), borderColor)
            }
            alertLabelPaint.color = textColor
            alertTagPaint.color = textColor
            icon?.setTint(textColor)
            return
        }

        if (cameraAlert.active) {
            val overspeed = cameraAlert.overspeed
            val borderColor: Int
            var textColor = Color.WHITE
            if (cameraAlert.isHazard) {
                val hazardBg = FloatingPillBackground.hazard()
                borderColor = hazardBg.borderColor
                textColor = hazardBg.textColor
                hazardDistancePaint.color = Color.parseColor("#E5E7EB")
                hazardCaptionPaint.color = Color.argb(230, 255, 255, 255)
                hazardDividerPaint.color = Color.argb(82, 255, 255, 255)
                trackPaint.color = Color.argb(56, 255, 255, 255)
                fillPaint.color = Color.WHITE
                backgroundDrawable.apply {
                    shape = GradientDrawable.RECTANGLE
                    cornerRadius = resolvedCornerRadius()
                    orientation = GradientDrawable.Orientation.TOP_BOTTOM
                    setColors(hazardBg.colors)
                    setStroke(dp(2), borderColor)
                }
                hazardLabelPaint.color = textColor
                return
            }
            val cameraBg = FloatingPillBackground.camera(overspeed)
            if (cameraBg.pulsingBorder) {
                val alpha = (255f * (0.5f + 0.5f * pulseFactor)).roundToInt().coerceIn(0, 255)
                borderColor = Color.argb(
                    alpha,
                    Color.red(cameraBg.borderColor),
                    Color.green(cameraBg.borderColor),
                    Color.blue(cameraBg.borderColor),
                )
                textColor = cameraBg.textColor
            } else {
                borderColor = cameraBg.borderColor
                textColor = cameraBg.textColor
            }
            backgroundDrawable.apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = resolvedCornerRadius()
                setColors(cameraBg.colors)
                setStroke(dp(2), borderColor)
            }
            cameraSpeedPaint.color = textColor
            cameraUnitPaint.color = withAlpha(textColor, 0.82f)
            cameraExcessPaint.color = textColor
            cameraDistancePaint.color = withAlpha(textColor, 0.9f)
            trackPaint.color = Color.argb(56, 255, 255, 255)
            fillPaint.color = textColor
            return
        }

        if (isReadyBanner()) {
            backgroundDrawable.apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = resolvedCornerRadius()
                setColors(intArrayOf(COLOR_READY_BG_START, COLOR_READY_BG_END))
                setStroke(dp(2), COLOR_READY_BORDER)
            }
            currentStyle = "ready"
            primaryTextColor = Color.WHITE
            mutedTextColor = Color.WHITE
            bannerPaint.color = Color.WHITE
            checkIcon?.setTint(Color.WHITE)
            return
        }

        val style = when (payload.theme) {
            "dark", "light", "glass", "accent" -> payload.theme
            else -> if (payload.resolvedAppTheme == "light") "light" else "dark"
        }
        currentStyle = style

        val bgColor: Int
        val textColor: Int
        val borderColor: Int
        val iconColor: Int
        val trackColor: Int
        val borderWidthPx: Int

        when (style) {
            "light" -> {
                bgColor = Color.WHITE
                textColor = Color.parseColor("#0F172A")
                borderColor = Color.argb(41, 15, 23, 42)
                iconColor = payload.accentHex
                trackColor = Color.argb(31, 15, 23, 42)
                borderWidthPx = dp(1.5f).coerceAtLeast(1)
            }
            "glass" -> {
                bgColor = Color.parseColor("#BD0A0F1A")
                textColor = COLOR_DARK_TEXT
                borderColor = Color.parseColor("#3DFFFFFF")
                iconColor = payload.accentHex
                trackColor = Color.argb(61, 148, 163, 184)
                borderWidthPx = dp(1f).coerceAtLeast(1)
            }
            "accent" -> {
                bgColor = payload.accentHex
                textColor = payload.accentOnSolidHex
                borderColor = Color.argb(56, 255, 255, 255)
                iconColor = payload.accentOnSolidHex
                trackColor = Color.argb(56, 0, 0, 0)
                borderWidthPx = dp(1.5f).coerceAtLeast(1)
            }
            else -> {
                bgColor = Color.parseColor("#111827")
                textColor = COLOR_DARK_TEXT
                borderColor = Color.argb(87, 148, 163, 184)
                iconColor = payload.accentHex
                trackColor = Color.argb(61, 148, 163, 184)
                borderWidthPx = dp(1.5f).coerceAtLeast(1)
            }
        }

        primaryTextColor = textColor
        val muted = withAlpha(textColor, 0.68f)
        mutedTextColor = muted

        backgroundDrawable.apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = resolvedCornerRadius()
            setColors(FloatingPillBackground.solidColors(bgColor))
            setStroke(borderWidthPx, borderColor)
        }
        hoursPaint.color = textColor
        unitPaint.color = textColor
        limitPaint.color = muted
        labelPaint.color = muted
        tempValuePaint.color = textColor
        mixValuePaint.color = textColor
        mixUnitPaint.color = withAlpha(textColor, 0.8f)
        dividerPaint.color = withAlpha(textColor, 0.22f)
        dotPaint.color = when (contentMode()) {
            "temps", "mix" -> liveDotColor()
            else -> resourceDotColor()
        }
        trackPaint.color = trackColor
        fillPaint.color = when {
            payload.resourceStatus == "crit" -> COLOR_CRIT_DOT
            payload.resourceStatus == "warn" -> COLOR_WARN_DOT
            style == "accent" -> payload.accentOnSolidHex
            payload.recording -> COLOR_OK_DARK
            else -> payload.accentHex
        }
        oilIcon?.setTint(iconColor)
    }

    private fun withAlpha(color: Int, factor: Float): Int =
        Color.argb(
            (Color.alpha(color) * factor).roundToInt().coerceIn(0, 255),
            Color.red(color),
            Color.green(color),
            Color.blue(color),
        )

    private fun configureTheme() = applyAppearance()

    private fun applyLayoutMetrics() {
        val enlarged = isEnlargedActive()
        hoursPaint.textSize = sp(if (enlarged) 21f else 18f)
        unitPaint.textSize = sp(if (enlarged) 13f else 12f)
        limitPaint.textSize = sp(if (enlarged) 13f else 11.5f)
        labelPaint.textSize = sp(if (enlarged) 12f else 11f)
        tempValuePaint.textSize = sp(if (enlarged) 21f else 18f)
        mixValuePaint.textSize = sp(if (enlarged) 18.5f else 16.5f)
        mixUnitPaint.textSize = sp(if (enlarged) 12.5f else 11f)
        cameraSpeedPaint.textSize = sp(if (enlarged) 24f else 17.5f)
        cameraUnitPaint.textSize = sp(if (enlarged) 13f else 10.5f)
        cameraExcessPaint.textSize = sp(if (enlarged) 13f else 11.5f)
        hazardLabelPaint.textSize = sp(if (enlarged) 17.5f else 14.5f)
        hazardDistancePaint.textSize = sp(14.5f)
        alertLabelPaint.textSize = sp(if (enlarged) 18.5f else 15.5f)
        alertTagPaint.textSize = sp(if (enlarged) 12f else 10f)
        bannerPaint.textSize = sp(if (enlarged) 18.5f else 15.5f)
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        syncPulse()
    }

    override fun onDetachedFromWindow() {
        stopPulse()
        stopBounce()
        super.onDetachedFromWindow()
    }

    override fun onVisibilityChanged(changedView: View, visibility: Int) {
        super.onVisibilityChanged(changedView, visibility)
        if (visibility == View.VISIBLE) {
            syncPulse()
        } else {
            stopPulse()
            stopBounce()
        }
    }

    private fun hoursRowWidth(): Float =
        dotSizePx +
            gapPx +
            iconSizePx +
            gapPx +
            hoursPaint.measureText(formatHours()) +
            dp(2) +
            unitPaint.measureText("ч") +
            gapPx +
            limitPaint.measureText("/${formatLimit()}")

    private fun tempsRowWidth(): Float =
        dotSizePx +
            gapPx +
            labelPaint.measureText("ОЖ") +
            labelGapPx +
            tempValuePaint.measureText(formatTemp(effectiveCoolant())) +
            pairGapPx +
            dividerWidthPx +
            pairGapPx +
            labelPaint.measureText("АКПП") +
            labelGapPx +
            tempValuePaint.measureText(formatTemp(effectiveAtf()))

    private fun mixRowWidth(): Float =
        dotSizePx +
            gapPx +
            mixValuePaint.measureText(formatHours()) +
            dp(1) +
            mixUnitPaint.measureText("ч") +
            pairGapPx +
            dividerWidthPx +
            pairGapPx +
            mixValuePaint.measureText(formatTemp(effectiveCoolant())) +
            dp(2) +
            limitPaint.measureText("/") +
            dp(2) +
            mixValuePaint.measureText(formatTemp(effectiveAtf()))

    private fun measureHoursWidth(): Float =
        paddingLeftPx + hoursRowWidth() + paddingRightPx

    private fun measureTempsWidth(): Float =
        paddingLeftPx + tempsRowWidth() + paddingRightPx

    private fun measureMixWidth(): Float =
        paddingLeftPx + mixRowWidth() + paddingRightPx

    private fun cameraRowWidth(): Float {
        val signSize = currentCameraSignSize()
        val tagPad = currentTagPad()
        val speedText = cameraAlert.currentSpeedKmh?.toString() ?: "\u2014"
        val excessText = if (cameraAlert.overspeed && cameraAlert.excessKmh > 0) {
            "+${cameraAlert.excessKmh}"
        } else {
            ""
        }
        return signSize +
            gapPx +
            cameraSpeedPaint.measureText(speedText) +
            dp(2) +
            cameraUnitPaint.measureText("км/ч") +
            (if (excessText.isNotEmpty()) gapPx + cameraExcessPaint.measureText(excessText) + tagPad * 2 else 0f)
    }

    private fun measureCameraWidth(): Float =
        paddingLeftPx + cameraRowWidth() + paddingRightPx

    private fun hazardRowWidth(label: String, distance: String): Float =
        hazardSignSlotWidthPx +
            gapPx +
            hazardLabelPaint.measureText(label) +
            (if (distance.isNotEmpty()) {
                hazardDividerGapPx * 2 + dividerWidthPx + hazardDistancePaint.measureText(distance)
            } else 0f)

    private fun compactHazardDistance(): String =
        FloatingPillCameraAlert.formatShortDistanceLabel(cameraAlert.distanceM)

    private fun compactHazardLabel(): String {
        val distance = compactHazardDistance()
        val reserved = paddingLeftPx + paddingRightPx + hazardSignSlotWidthPx + gapPx +
            (if (distance.isNotEmpty()) {
                hazardDividerGapPx * 2 + dividerWidthPx + hazardDistancePaint.measureText(distance)
            } else 0f)
        return fittedHazardLabel(enlargedWidthPx - reserved)
    }

    private fun measureHazardWidth(): Float =
        paddingLeftPx + hazardRowWidth(compactHazardLabel(), compactHazardDistance()) + paddingRightPx

    private fun fittedHazardLabel(maxWidth: Float): String =
        FloatingPillSizing.ellipsize(
            cameraAlert.hazardLabel,
            maxWidth,
            measure = { hazardLabelPaint.measureText(it) },
        )

    private fun currentCameraSignSize(): Float =
        (if (isEnlargedActive()) enlargedCameraSignSizePx else cameraSignSizePx).toFloat()

    private fun currentAlertIconSize(): Float =
        (if (isEnlargedActive()) enlargedAlertIconSizePx else alertIconSizePx).toFloat()

    private fun alertRowWidth(level: String): Float {
        val label = alertLabelText(level)
        val tag = alertTagText()
        val tagPad = currentTagPad()
        return currentAlertIconSize() +
            gapPx +
            alertLabelPaint.measureText(label) +
            (if (tag.isNotEmpty()) gapPx + alertTagPaint.measureText(tag) + tagPad * 2 else 0f)
    }

    private fun bannerRowWidth(): Float =
        currentAlertIconSize() + gapPx + bannerPaint.measureText(bannerText())

    private fun currentTagHeight(): Float =
        (if (isEnlargedActive()) enlargedTagHeightPx else tagHeightPx).toFloat()

    private fun currentTagPad(): Float =
        (if (isEnlargedActive()) enlargedTagPadPx else tagPadPx).toFloat()

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        applyLayoutMetrics()
        if (isEnlargedActive()) {
            baseContentWidth = enlargedWidthPx
            baseContentHeight = enlargedHeightPx
            val scaledWidth = ceil(enlargedWidthPx * effectiveScaleX).toInt().coerceAtLeast(1)
            val scaledHeight = ceil(enlargedHeightPx * effectiveScaleY).toInt().coerceAtLeast(1)
            setMeasuredDimension(
                resolveSize(scaledWidth, widthMeasureSpec),
                resolveSize(scaledHeight, heightMeasureSpec),
            )
            return
        }
        val alertLevel = activeAlertLevel()
        val contentWidth = if (alertLevel != null) {
            paddingLeftPx + alertRowWidth(alertLevel) + paddingRightPx
        } else if (cameraAlert.active) {
            if (cameraAlert.isHazard) measureHazardWidth() else measureCameraWidth()
        } else if (isReadyBanner()) {
            paddingLeftPx + bannerRowWidth() + paddingRightPx
        } else {
            when (contentMode()) {
                "temps" -> measureTempsWidth()
                "mix" -> measureMixWidth()
                else -> measureHoursWidth()
            }
        }
        val desiredWidth = max(minWidthPx, ceil(contentWidth).toInt())
        baseContentWidth = desiredWidth
        baseContentHeight = heightPx
        val scaledWidth = ceil(desiredWidth * effectiveScale).toInt().coerceAtLeast(1)
        val scaledHeight = ceil(heightPx * effectiveScale).toInt().coerceAtLeast(1)
        setMeasuredDimension(
            resolveSize(scaledWidth, widthMeasureSpec),
            resolveSize(scaledHeight, heightMeasureSpec),
        )
    }

    private val contentWidthPx: Float
        get() = (if (baseContentWidth > 0) baseContentWidth else width).toFloat()

    private val contentHeightPx: Float
        get() = (if (baseContentHeight > 0) baseContentHeight else height).toFloat()

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        applyLayoutMetrics()
        if (isEnlargedActive()) {
            drawEnlarged(canvas)
            return
        }
        val scaled = effectiveScale != 1f
        if (scaled) {
            canvas.save()
            canvas.scale(effectiveScale, effectiveScale)
        }
        val alertLevel = activeAlertLevel()
        if (alertLevel != null) {
            drawAlert(canvas, alertLevel)
        } else if (cameraAlert.active) {
            if (cameraAlert.isHazard) drawHazard(canvas) else drawCamera(canvas)
        } else if (isReadyBanner()) {
            drawReadyBanner(canvas)
        } else {
            when (contentMode()) {
                "temps" -> drawTemps(canvas)
                "mix" -> drawMix(canvas)
                else -> drawHours(canvas)
            }
        }
        if (scaled) {
            canvas.restore()
        }
    }

    private fun drawHours(canvas: Canvas) {
        drawHoursRow(canvas, paddingLeftPx.toFloat(), contentHeightPx / 2f - dp(1))
        drawResourceTrack(canvas)
    }

    private fun drawHoursRow(canvas: Canvas, startX: Float, cy: Float) {
        var x = startX

        canvas.drawCircle(x + dotSizePx / 2f, cy, dotSizePx / 2f, dotPaint)
        x += dotSizePx + gapPx

        val iconTop = cy - iconSizePx / 2f
        oilIcon?.let { icon ->
            icon.setBounds(x.roundToInt(), iconTop.roundToInt(), (x + iconSizePx).roundToInt(), (iconTop + iconSizePx).roundToInt())
            icon.draw(canvas)
        }
        x += iconSizePx + gapPx

        val baseline = cy - (hoursPaint.ascent() + hoursPaint.descent()) / 2f
        val hoursText = formatHours()
        canvas.drawText(hoursText, x, baseline, hoursPaint)
        x += hoursPaint.measureText(hoursText) + dp(2)

        canvas.drawText("ч", x, baseline, unitPaint)
        x += unitPaint.measureText("ч") + gapPx

        canvas.drawText("/${formatLimit()}", x, baseline, limitPaint)
    }

    private fun drawTemps(canvas: Canvas) {
        drawTempsRow(canvas, paddingLeftPx.toFloat(), contentHeightPx / 2f - dp(1))
    }

    private fun drawTempsRow(canvas: Canvas, startX: Float, cy: Float) {
        var x = startX

        canvas.drawCircle(x + dotSizePx / 2f, cy, dotSizePx / 2f, dotPaint)
        x += dotSizePx + gapPx

        val labelBaseline = cy - (labelPaint.ascent() + labelPaint.descent()) / 2f
        val valueBaseline = cy - (tempValuePaint.ascent() + tempValuePaint.descent()) / 2f

        canvas.drawText("ОЖ", x, labelBaseline, labelPaint)
        x += labelPaint.measureText("ОЖ") + labelGapPx
        val coolant = effectiveCoolant()
        val coolantText = formatTemp(coolant)
        tempValuePaint.color = tempColor(coolant, isAtf = false)
        canvas.drawText(coolantText, x, valueBaseline, tempValuePaint)
        x += tempValuePaint.measureText(coolantText) + pairGapPx

        drawDivider(canvas, x, cy)
        x += dividerWidthPx + pairGapPx

        canvas.drawText("АКПП", x, labelBaseline, labelPaint)
        x += labelPaint.measureText("АКПП") + labelGapPx
        val atf = effectiveAtf()
        val atfText = formatTemp(atf)
        tempValuePaint.color = tempColor(atf, isAtf = true)
        canvas.drawText(atfText, x, valueBaseline, tempValuePaint)
    }

    private fun drawMix(canvas: Canvas) {
        drawMixRow(canvas, paddingLeftPx.toFloat(), contentHeightPx / 2f - dp(1))
        drawResourceTrack(canvas)
    }

    private fun drawMixRow(canvas: Canvas, startX: Float, cy: Float) {
        var x = startX

        canvas.drawCircle(x + dotSizePx / 2f, cy, dotSizePx / 2f, dotPaint)
        x += dotSizePx + gapPx

        val valueBaseline = cy - (mixValuePaint.ascent() + mixValuePaint.descent()) / 2f
        val unitBaseline = cy - (mixUnitPaint.ascent() + mixUnitPaint.descent()) / 2f
        val slashBaseline = cy - (limitPaint.ascent() + limitPaint.descent()) / 2f

        val hoursText = formatHours()
        mixValuePaint.color = primaryTextColor
        canvas.drawText(hoursText, x, valueBaseline, mixValuePaint)
        x += mixValuePaint.measureText(hoursText) + dp(1)
        canvas.drawText("ч", x, unitBaseline, mixUnitPaint)
        x += mixUnitPaint.measureText("ч") + pairGapPx

        drawDivider(canvas, x, cy)
        x += dividerWidthPx + pairGapPx

        val coolant = effectiveCoolant()
        val coolantText = formatTemp(coolant)
        mixValuePaint.color = tempColor(coolant, isAtf = false)
        canvas.drawText(coolantText, x, valueBaseline, mixValuePaint)
        x += mixValuePaint.measureText(coolantText) + dp(2)

        canvas.drawText("/", x, slashBaseline, limitPaint)
        x += limitPaint.measureText("/") + dp(2)

        val atf = effectiveAtf()
        val atfText = formatTemp(atf)
        mixValuePaint.color = tempColor(atf, isAtf = true)
        canvas.drawText(atfText, x, valueBaseline, mixValuePaint)
    }

    private fun drawEnlarged(canvas: Canvas) {
        val sx = effectiveScaleX
        val sy = effectiveScaleY
        val baseW = enlargedWidthPx.toFloat()
        val baseH = enlargedHeightPx.toFloat()
        val viewW = width.toFloat().takeIf { it > 0f } ?: (baseW * sx)
        val viewH = height.toFloat().takeIf { it > 0f } ?: (baseH * sy)
        val contentScale = min(viewW / baseW, viewH / baseH).coerceAtLeast(0.01f)
        val padTop = dp(12) * sy
        val padBottom = dp(12) * sy
        val padH = dp(15) * sx

        val alertLevel = activeAlertLevel()
        val hazardActive = alertLevel == null && cameraAlert.active && cameraAlert.isHazard
        val cameraActive = alertLevel == null && cameraAlert.active && !cameraAlert.isHazard
        val bannerActive = alertLevel == null && !hazardActive && !cameraActive && isReadyBanner()
        val mode = when {
            alertLevel != null -> "alert"
            hazardActive -> "hazard"
            cameraActive -> "camera"
            bannerActive -> "banner"
            else -> contentMode()
        }
        val rowHeight = when (mode) {
            "alert" -> maxOf(
                currentAlertIconSize(),
                currentTagHeight(),
                alertLabelPaint.descent() - alertLabelPaint.ascent(),
                alertTagPaint.descent() - alertTagPaint.ascent(),
            )
            "banner" -> maxOf(
                currentAlertIconSize(),
                bannerPaint.descent() - bannerPaint.ascent(),
            )
            "hazard" -> maxOf(
                currentAlertIconSize(),
                hazardSignSlotHeightPx.toFloat(),
                hazardLabelPaint.descent() - hazardLabelPaint.ascent(),
            )
            "camera" -> maxOf(
                currentCameraSignSize(),
                maxOf(
                    currentTagHeight(),
                    cameraSpeedPaint.descent() - cameraSpeedPaint.ascent(),
                ),
            )
            else -> max(
                max(
                    hoursPaint.descent() - hoursPaint.ascent(),
                    max(
                        tempValuePaint.descent() - tempValuePaint.ascent(),
                        mixValuePaint.descent() - mixValuePaint.ascent(),
                    ),
                ),
                max(dotSizePx.toFloat(), iconSizePx.toFloat()),
            )
        }
        val rowOffsetX = (viewW - baseW * contentScale) / 2f
        val rowTop = when (mode) {
            "alert", "banner" -> (viewH - rowHeight * contentScale) / 2f
            "hazard" -> dp(9) * sy
            else -> padTop
        }
        canvas.save()
        canvas.translate(rowOffsetX, rowTop)
        canvas.scale(contentScale, contentScale)
        val cy = rowHeight / 2f
        when (mode) {
            "alert" -> {
                val level = alertLevel ?: "warn"
                val baseLabelSize = sp(18.5f)
                val maxRowWidth = (baseW - dp(10) * 2f).coerceAtLeast(1f)
                val iconSize = currentAlertIconSize()
                val tag = alertTagText()
                val tagWidth = if (tag.isNotEmpty()) {
                    gapPx + alertTagPaint.measureText(tag) + currentTagPad() * 2f
                } else {
                    0f
                }
                val maxLabelWidth = (maxRowWidth - iconSize - gapPx - tagWidth).coerceAtLeast(1f)
                val rawLabel = alertLabelText(level)
                val labelSize = FloatingPillSizing.fitTextSize(
                    baseSize = baseLabelSize,
                    minSize = sp(12f),
                    maxWidth = maxLabelWidth,
                    step = sp(0.5f),
                ) { size ->
                    alertLabelPaint.textSize = size
                    alertLabelPaint.measureText(rawLabel)
                }
                alertLabelPaint.textSize = labelSize
                val label = FloatingPillSizing.ellipsize(
                    rawLabel,
                    maxLabelWidth,
                    measure = { alertLabelPaint.measureText(it) },
                )
                val rowWidth = iconSize + gapPx + alertLabelPaint.measureText(label) + tagWidth
                val startX = FloatingPillSizing.centeredRowStartX(baseW, rowWidth, dp(10).toFloat())
                drawAlertRow(canvas, startX, cy, level, labelOverride = label)
                alertLabelPaint.textSize = baseLabelSize
            }
            "banner" -> {
                val baseBannerSize = sp(18.5f)
                val maxRowWidth = (baseW - dp(10) * 2f).coerceAtLeast(1f)
                val iconSize = currentAlertIconSize()
                val maxTextWidth = (maxRowWidth - iconSize - gapPx).coerceAtLeast(1f)
                val rawBanner = bannerText()
                val textSize = FloatingPillSizing.fitTextSize(
                    baseSize = baseBannerSize,
                    minSize = sp(12f),
                    maxWidth = maxTextWidth,
                    step = sp(0.5f),
                ) { size ->
                    bannerPaint.textSize = size
                    bannerPaint.measureText(rawBanner)
                }
                bannerPaint.textSize = textSize
                val text = FloatingPillSizing.ellipsize(
                    rawBanner,
                    maxTextWidth,
                    measure = { bannerPaint.measureText(it) },
                )
                val rowWidth = iconSize + gapPx + bannerPaint.measureText(text)
                val startX = FloatingPillSizing.centeredRowStartX(baseW, rowWidth, dp(10).toFloat())
                drawReadyBannerRow(canvas, startX, cy, textOverride = text)
                bannerPaint.textSize = baseBannerSize
            }
            "hazard" -> {
                val baseLabelSize = sp(17.5f)
                hazardLabelPaint.textSize = baseLabelSize
                val maxLabelWidth = (baseW - dp(10) * 2f - hazardSignSlotWidthPx - gapPx).coerceAtLeast(1f)
                val labelSize = FloatingPillSizing.fitTextSize(
                    baseSize = baseLabelSize,
                    minSize = sp(11f),
                    maxWidth = maxLabelWidth,
                    step = sp(0.5f),
                ) { size ->
                    hazardLabelPaint.textSize = size
                    hazardLabelPaint.measureText(cameraAlert.hazardLabel)
                }
                hazardLabelPaint.textSize = labelSize
                val label = FloatingPillSizing.ellipsize(
                    cameraAlert.hazardLabel,
                    maxLabelWidth,
                    measure = { hazardLabelPaint.measureText(it) },
                )
                drawHazardRow(
                    canvas = canvas,
                    startX = FloatingPillSizing.centeredRowStartX(
                        baseW,
                        hazardRowWidth(label, ""),
                        dp(10).toFloat(),
                    ),
                    cy = cy,
                    label = label,
                    inlineDistance = false,
                )
                hazardLabelPaint.textSize = baseLabelSize
            }
            "camera" -> drawCameraRow(canvas, (baseW - cameraRowWidth()) / 2f, cy)
            "temps" -> drawTempsRow(canvas, (baseW - tempsRowWidth()) / 2f, cy)
            "mix" -> drawMixRow(canvas, (baseW - mixRowWidth()) / 2f, cy)
            else -> drawHoursRow(canvas, (baseW - hoursRowWidth()) / 2f, cy)
        }
        canvas.restore()

        val barsLeft = padH
        val barsWidth = viewW - padH * 2f
        val barHeight = dp(5) * contentScale
        val tempBarHeight = dp(6) * contentScale
        val barGap = dp(6) * contentScale
        val pairGap = dp(8) * sx
        val bottom = viewH - padBottom
        if (mode == "hazard") {
            val caption = FloatingPillCameraAlert.formatHazardDistanceLabel(
                cameraAlert.distanceM,
                cameraAlert.isPassed,
            )
            if (caption.isNotEmpty()) {
                val barHeight = dp(6f) * contentScale
                val barTop = FloatingPillSizing.enlargedBottomBarTop(viewH, padBottom, barHeight)
                val rowBottom = padTop + rowHeight * contentScale
                hazardCaptionPaint.textSize = sp(12.5f) * contentScale
                val captionCy = (rowBottom + barTop) / 2f
                val captionBaseline = captionCy - (hazardCaptionPaint.ascent() + hazardCaptionPaint.descent()) / 2f
                canvas.drawText(caption, viewW / 2f, captionBaseline, hazardCaptionPaint)
                val barLeft = rowOffsetX + dp(15f) * contentScale
                val barWidth = baseW * contentScale - dp(30f) * contentScale
                drawEnlargedBar(
                    canvas = canvas,
                    left = barLeft,
                    top = barTop,
                    barWidth = barWidth,
                    barHeight = barHeight,
                    fraction = FloatingPillSizing.distanceBarFraction(
                        cameraAlert.distanceM,
                        cameraAlert.zoneDistanceM,
                    ),
                    fillColor = fillPaint.color,
                )
            }
        }
        if (mode == "camera") {
            val distanceLabel = FloatingPillCameraAlert.formatDistanceLabel(
                cameraAlert.distanceM,
                cameraAlert.isPassed,
            )
            if (distanceLabel.isNotEmpty()) {
                val rowBottom = padTop + rowHeight * contentScale
                val barTop = bottom - tempBarHeight
                cameraDistancePaint.textSize = sp(12f) * contentScale
                val labelCy = (rowBottom + barTop) / 2f
                val labelBaseline = labelCy - (cameraDistancePaint.ascent() + cameraDistancePaint.descent()) / 2f
                canvas.drawText(distanceLabel, viewW / 2f, labelBaseline, cameraDistancePaint)
            }
            drawEnlargedBar(
                canvas = canvas,
                left = barsLeft,
                top = bottom - tempBarHeight,
                barWidth = barsWidth,
                barHeight = tempBarHeight,
                fraction = FloatingPillSizing.distanceBarFraction(
                    cameraAlert.distanceM,
                    cameraAlert.zoneDistanceM,
                ),
                fillColor = fillPaint.color,
            )
        }
        if (mode == "hours" || mode == "mix") {
            val resourceBottom = if (mode == "mix") bottom - tempBarHeight - barGap else bottom
            drawEnlargedBar(
                canvas = canvas,
                left = barsLeft,
                top = resourceBottom - barHeight,
                barWidth = barsWidth,
                barHeight = barHeight,
                fraction = (payload.hours / payload.limit).coerceIn(0.0, 1.0).toFloat(),
                fillColor = fillPaint.color,
            )
        }
        if (mode == "temps" || mode == "mix") {
            val pairTop = bottom - tempBarHeight
            val halfWidth = (barsWidth - pairGap) / 2f
            val coolant = effectiveCoolant()
            val atf = effectiveAtf()
            drawEnlargedBar(
                canvas = canvas,
                left = barsLeft,
                top = pairTop,
                barWidth = halfWidth,
                barHeight = tempBarHeight,
                fraction = FloatingPillSizing.tempBarFraction(coolant),
                fillColor = tempColor(coolant, isAtf = false),
            )
            drawEnlargedBar(
                canvas = canvas,
                left = barsLeft + halfWidth + pairGap,
                top = pairTop,
                barWidth = halfWidth,
                barHeight = tempBarHeight,
                fraction = FloatingPillSizing.tempBarFraction(atf),
                fillColor = tempColor(atf, isAtf = true),
            )
        }
    }

    private fun drawEnlargedBar(
        canvas: Canvas,
        left: Float,
        top: Float,
        barWidth: Float,
        barHeight: Float,
        fraction: Float,
        fillColor: Int,
    ) {
        if (barWidth <= 0f || barHeight <= 0f) return
        val radius = barHeight / 2f
        rect.set(left, top, left + barWidth, top + barHeight)
        canvas.drawRoundRect(rect, radius, radius, trackPaint)
        val fillWidth = barWidth * fraction.coerceIn(0f, 1f)
        if (fillWidth <= 0f) return
        val previousColor = fillPaint.color
        fillPaint.color = fillColor
        val fillRadius = min(radius, fillWidth / 2f)
        rect.set(left, top, left + fillWidth, top + barHeight)
        canvas.drawRoundRect(rect, fillRadius, fillRadius, fillPaint)
        fillPaint.color = previousColor
    }

    private fun drawDivider(canvas: Canvas, x: Float, cy: Float) {
        val half = dividerHeightPx / 2f
        rect.set(x, cy - half, x + dividerWidthPx, cy + half)
        canvas.drawRect(rect, dividerPaint)
    }

    private fun drawResourceTrack(canvas: Canvas) {
        val w = contentWidthPx
        val h = contentHeightPx
        val trackLeft = trackInsetPx.toFloat()
        val trackRight = w - trackInsetPx.toFloat()
        val trackTop = h - trackBottomPx - trackHeightPx
        val trackBottom = h - trackBottomPx.toFloat()
        val radius = trackHeightPx / 2f
        rect.set(trackLeft, trackTop.toFloat(), trackRight, trackBottom)
        canvas.drawRoundRect(rect, radius, radius, trackPaint)

        val ratio = (payload.hours / payload.limit).coerceIn(0.0, 1.0)
        val fillWidth = (trackRight - trackLeft) * ratio.toFloat()
        if (fillWidth > 0f) {
            rect.set(trackLeft, trackTop.toFloat(), trackLeft + fillWidth, trackBottom)
            canvas.drawRoundRect(rect, radius, radius, fillPaint)
        }
    }

    private fun drawAlert(canvas: Canvas, level: String) {
        drawAlertRow(canvas, paddingLeftPx.toFloat(), contentHeightPx / 2f - dp(1), level)
    }

    private fun drawAlertRow(
        canvas: Canvas,
        startX: Float,
        cy: Float,
        level: String,
        labelOverride: String? = null,
    ) {
        var x = startX
        val iconSize = currentAlertIconSize()
        val tagHeight = currentTagHeight()
        val tagPad = currentTagPad()

        val icon = if (level == "crit") critIcon else warnIcon
        val iconTop = cy - iconSize / 2f
        icon?.let { drawable ->
            drawable.setBounds(
                x.roundToInt(),
                iconTop.roundToInt(),
                (x + iconSize).roundToInt(),
                (iconTop + iconSize).roundToInt(),
            )
            drawable.draw(canvas)
        }
        x += iconSize + gapPx

        val label = labelOverride ?: alertLabelText(level)
        val baseline = cy - (alertLabelPaint.ascent() + alertLabelPaint.descent()) / 2f
        canvas.drawText(label, x, baseline, alertLabelPaint)
        x += alertLabelPaint.measureText(label)

        val tag = alertTagText()
        if (tag.isNotEmpty()) {
            x += gapPx
            val tagWidth = alertTagPaint.measureText(tag) + tagPad * 2f
            val tagTop = cy - tagHeight / 2f
            val tagBottom = cy + tagHeight / 2f
            rect.set(x, tagTop, x + tagWidth, tagBottom)
            val radius = tagHeight / 2f
            canvas.drawRoundRect(rect, radius, radius, tagBgPaint)
            val tagBaseline = cy - (alertTagPaint.ascent() + alertTagPaint.descent()) / 2f
            canvas.drawText(tag, x + tagPad, tagBaseline, alertTagPaint)
        }
    }

    private fun drawHazard(canvas: Canvas) {
        drawHazardRow(
            canvas = canvas,
            startX = paddingLeftPx.toFloat(),
            cy = contentHeightPx / 2f - dp(1),
            label = compactHazardLabel(),
            inlineDistance = true,
        )
    }

    private fun drawHazardRow(
        canvas: Canvas,
        startX: Float,
        cy: Float,
        label: String,
        inlineDistance: Boolean,
    ) {
        var x = startX
        val slotWidth = hazardSignSlotWidthPx.toFloat()
        val slotHeight = hazardSignSlotHeightPx.toFloat()
        hazardSignDrawer.draw(canvas, x, cy - slotHeight / 2f, x + slotWidth, cy + slotHeight / 2f, cameraAlert.hazardType)
        x += slotWidth + gapPx

        val labelBaseline = cy - (hazardLabelPaint.ascent() + hazardLabelPaint.descent()) / 2f
        canvas.drawText(label, x, labelBaseline, hazardLabelPaint)
        x += hazardLabelPaint.measureText(label)

        if (inlineDistance) {
            val distance = compactHazardDistance()
            if (distance.isNotEmpty()) {
                x += hazardDividerGapPx
                val dividerHalf = hazardDividerHeightPx / 2f
                rect.set(x, cy - dividerHalf, x + dividerWidthPx, cy + dividerHalf)
                canvas.drawRect(rect, hazardDividerPaint)
                x += dividerWidthPx + hazardDividerGapPx
                val distanceBaseline = cy - (hazardDistancePaint.ascent() + hazardDistancePaint.descent()) / 2f
                canvas.drawText(distance, x, distanceBaseline, hazardDistancePaint)
            }
        }
    }

    private fun drawCamera(canvas: Canvas) {
        drawCameraRow(canvas, paddingLeftPx.toFloat(), contentHeightPx / 2f - dp(1))
    }

    private fun drawCameraRow(canvas: Canvas, startX: Float, cy: Float) {
        var x = startX
        val enlarged = isEnlargedActive()
        val signSize = currentCameraSignSize()
        val tagHeight = currentTagHeight()
        val tagPad = currentTagPad()

        val radius = signSize / 2f
        val cx = x + radius
        val limitText = cameraAlert.speedLimitKmh?.toString() ?: "\u2014"
        val ringWidth = dp(if (enlarged) 3f else 2.5f).coerceAtLeast(dp(2))
        cameraSignRingPaint.strokeWidth = ringWidth.toFloat()
        canvas.drawCircle(cx, cy, radius, cameraSignFillPaint)
        canvas.drawCircle(cx, cy, radius - ringWidth / 2f, cameraSignRingPaint)
        cameraSignTextPaint.textSize = when {
            limitText.length <= 2 -> sp(if (enlarged) 15f else 13f)
            else -> sp(if (enlarged) 11.5f else 10.5f)
        }
        val signBaseline = cy - (cameraSignTextPaint.ascent() + cameraSignTextPaint.descent()) / 2f
        canvas.drawText(limitText, cx, signBaseline, cameraSignTextPaint)
        x += signSize + gapPx

        val speedText = cameraAlert.currentSpeedKmh?.toString() ?: "\u2014"
        val valueBaseline = cy - (cameraSpeedPaint.ascent() + cameraSpeedPaint.descent()) / 2f
        canvas.drawText(speedText, x, valueBaseline, cameraSpeedPaint)
        x += cameraSpeedPaint.measureText(speedText) + dp(2)

        val unitBaseline = cy - (cameraUnitPaint.ascent() + cameraUnitPaint.descent()) / 2f + dp(2)
        canvas.drawText("км/ч", x, unitBaseline, cameraUnitPaint)
        x += cameraUnitPaint.measureText("км/ч")

        if (cameraAlert.overspeed && cameraAlert.excessKmh > 0) {
            val excessText = "+${cameraAlert.excessKmh}"
            x += gapPx
            val tagWidth = cameraExcessPaint.measureText(excessText) + tagPad * 2
            val tagTop = cy - tagHeight / 2f
            val tagBottom = cy + tagHeight / 2f
            rect.set(x, tagTop, x + tagWidth, tagBottom)
            canvas.drawRoundRect(rect, tagHeight / 2f, tagHeight / 2f, tagBgPaint)
            val tagBaseline = cy - (cameraExcessPaint.ascent() + cameraExcessPaint.descent()) / 2f
            canvas.drawText(excessText, x + tagPad, tagBaseline, cameraExcessPaint)
        }
    }

    private fun drawReadyBanner(canvas: Canvas) {
        drawReadyBannerRow(canvas, paddingLeftPx.toFloat(), contentHeightPx / 2f)
    }

    private fun drawReadyBannerRow(
        canvas: Canvas,
        startX: Float,
        cy: Float,
        textOverride: String? = null,
    ) {
        var x = startX
        val iconSize = currentAlertIconSize()
        checkIcon?.let { drawable ->
            val iconTop = cy - iconSize / 2f
            drawable.setBounds(
                x.roundToInt(),
                iconTop.roundToInt(),
                (x + iconSize).roundToInt(),
                (iconTop + iconSize).roundToInt(),
            )
            drawable.draw(canvas)
        }
        x += iconSize + gapPx

        val text = textOverride ?: bannerText()
        val baseline = cy - (bannerPaint.ascent() + bannerPaint.descent()) / 2f
        canvas.drawText(text, x, baseline, bannerPaint)
    }

    private fun formatHours(): String = String.format(Locale.US, "%.1f", payload.hours)

    private fun formatLimit(): String {
        val rounded = payload.limit.roundToInt()
        return if (abs(payload.limit - rounded) < 0.05) {
            rounded.toString()
        } else {
            String.format(Locale.US, "%.1f", payload.limit)
        }
    }

    private fun dp(value: Int): Int =
        TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), resources.displayMetrics).roundToInt()

    private fun dp(value: Float): Int =
        TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, resources.displayMetrics).roundToInt()

    companion object {
        const val MIN_SCALE = FloatingPillSizing.MIN_COMPACT_SCALE
        const val MAX_SCALE = FloatingPillSizing.MAX_COMPACT_SCALE
        const val ENLARGED_MIN_SCALE = FloatingPillSizing.MIN_ENLARGED_SCALE
        const val ENLARGED_MAX_SCALE = FloatingPillSizing.MAX_ENLARGED_SCALE
        private const val PULSE_DURATION_MS = 1100L
        private const val BOUNCE_DURATION_MS = 260L
        private const val COLD_ZONE_C = 45.0
        private const val COOLANT_HOT_ZONE_C = 98.0
        private const val ATF_HOT_ZONE_C = 96.0

        private val COLOR_DARK_TEXT = Color.parseColor("#F8FAFC")
        private val COLOR_READY_BG_START = Color.parseColor("#065F46")
        private val COLOR_READY_BG_END = Color.parseColor("#059669")
        private val COLOR_READY_BORDER = Color.parseColor("#6EE7B7")
        private val COLOR_SIGN_RING = Color.parseColor("#DC2626")
        private val COLOR_SIGN_TEXT = Color.parseColor("#0F172A")
        private val COLOR_IDLE_DOT = Color.parseColor("#64748B")
        private val COLOR_CRIT_DOT = Color.parseColor("#F43F5E")
        private val COLOR_WARN_DOT = Color.parseColor("#F59E0B")
        private val COLOR_COLD_DARK = Color.parseColor("#38BDF8")
        private val COLOR_OK_DARK = Color.parseColor("#34D399")
        private val COLOR_HOT_DARK = Color.parseColor("#FB923C")
        private val COLOR_COLD_LIGHT = Color.parseColor("#0284C7")
        private val COLOR_OK_LIGHT = Color.parseColor("#059669")
        private val COLOR_HOT_LIGHT = Color.parseColor("#C2410C")
    }
}
