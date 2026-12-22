package com.northdevstudio.santafeobd

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import com.northdevstudio.santafeobd.camera.HazardCatalog
import kotlin.math.min

/** Draws bundled road-sign bitmaps fitted into the shared hazard sign slot. */
class HazardSignDrawer(context: Context) {
    private val resources = context.resources
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        isFilterBitmap = true
        isDither = true
    }
    private val cache = HashMap<Int, Bitmap?>()
    private val src = Rect()
    private val dst = RectF()

    fun draw(canvas: Canvas, left: Float, top: Float, right: Float, bottom: Float, hazardType: Int) {
        val slotWidth = right - left
        val slotHeight = bottom - top
        if (slotWidth <= 0f || slotHeight <= 0f) return
        val bitmap = bitmapFor(hazardType) ?: return
        val scale = min(slotWidth / bitmap.width, slotHeight / bitmap.height)
        val drawWidth = bitmap.width * scale
        val drawHeight = bitmap.height * scale
        val drawLeft = left + (slotWidth - drawWidth) / 2f
        val drawTop = top + (slotHeight - drawHeight) / 2f
        src.set(0, 0, bitmap.width, bitmap.height)
        dst.set(drawLeft, drawTop, drawLeft + drawWidth, drawTop + drawHeight)
        canvas.drawBitmap(bitmap, src, dst, paint)
    }

    private fun bitmapFor(hazardType: Int): Bitmap? {
        val resId = drawableResFor(HazardCatalog.signKeyFor(hazardType))
        if (cache.containsKey(resId)) return cache[resId]
        val bitmap = BitmapFactory.decodeResource(resources, resId)
        cache[resId] = bitmap
        return bitmap
    }

    private fun drawableResFor(signKey: String): Int = when (signKey) {
        "dps" -> R.drawable.hazard_sign_7_12
        "stop_line" -> R.drawable.hazard_sign_6_16
        "accident_area" -> R.drawable.hazard_sign_1_33
        "dangerous_crossing" -> R.drawable.hazard_sign_1_22
        "bus_lane" -> R.drawable.hazard_sign_5_11_1
        "shoulder" -> R.drawable.hazard_sign_1_19
        "marking" -> R.drawable.hazard_sign_5_15_2
        "tunnel" -> R.drawable.hazard_sign_1_31
        "no_stopping" -> R.drawable.hazard_sign_3_27
        "road_works" -> R.drawable.hazard_sign_1_25
        "rough_road" -> R.drawable.hazard_sign_1_16
        "accident" -> R.drawable.hazard_sign_1_33
        "speed_bump" -> R.drawable.hazard_sign_1_17
        "tram_crossing" -> R.drawable.hazard_sign_1_5
        "no_stop" -> R.drawable.hazard_sign_2_5
        "hidden_patrol" -> R.drawable.hazard_sign_7_13
        "camera_box" -> R.drawable.hazard_sign_8_23
        "pedestrian" -> R.drawable.hazard_sign_5_19_1
        "drone_control" -> R.drawable.hazard_sign_6_22
        "children" -> R.drawable.hazard_sign_1_23
        "give_way" -> R.drawable.hazard_sign_2_4
        "stop_sign" -> R.drawable.hazard_sign_2_5
        "settlement_start" -> R.drawable.hazard_sign_5_23_2
        "settlement_end" -> R.drawable.hazard_sign_5_24_2
        "railway_crossing" -> R.drawable.hazard_sign_1_1
        "turn_right" -> R.drawable.hazard_sign_1_11_1
        "height_limit" -> R.drawable.hazard_sign_3_13
        "turn_left" -> R.drawable.hazard_sign_1_11_2
        "no_overtaking" -> R.drawable.hazard_sign_3_20
        "overtaking_allowed" -> R.drawable.hazard_sign_3_21
        "gas_station" -> R.drawable.hazard_sign_7_3
        "charging_station" -> R.drawable.hazard_sign_8_26
        "gas_charging" -> R.drawable.hazard_sign_7_21
        else -> R.drawable.hazard_sign_8_23
    }
}
