package com.northdevstudio.santafeobd

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.media.ToneGenerator
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.roundToInt
import kotlin.math.sin

/**
 * Lightweight soft OEM-style chime synthesizer (pure PCM, no audio assets).
 * Keeps audio focus with transient ducking for the tone duration and releases it right after.
 */
object OemChimePlayer {
    private const val SAMPLE_RATE = 44100
    private const val FADE_IN_MS = 8
    private const val FOCUS_RELEASE_DELAY_MS = 500L
    private const val MASTER_GAIN = 0.9
    private const val SUSTAIN_RATIO = 0.5
    private const val RELEASE_DECAY = 1.7

    private data class Segment(val freqHz: Double, val durationMs: Int)

    private val mainHandler = Handler(Looper.getMainLooper())
    private val executor = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "oem-chime").apply { isDaemon = true }
    }
    private val lock = Any()
    private val requestSeq = AtomicInteger(0)

    private var activeTrack: AudioTrack? = null
    private var activeAudioManager: AudioManager? = null
    private var focusRequest: AudioFocusRequest? = null
    private var legacyFocusListener: AudioManager.OnAudioFocusChangeListener? = null

    private val abandonFocusRunnable = Runnable { abandonFocus() }

    fun play(context: Context, severity: String) {
        val appContext = context.applicationContext
        val kind = when (severity.trim().lowercase()) {
            "crit" -> "crit"
            "ready" -> "ready"
            else -> "warn"
        }
        val token = requestSeq.incrementAndGet()
        try {
            executor.execute {
                try {
                    synchronized(lock) {
                        mainHandler.removeCallbacks(abandonFocusRunnable)
                    }
                    val pcm = synthesize(kind)
                    if (token != requestSeq.get()) return@execute
                    val durationMs = pcm.size * 1000L / SAMPLE_RATE
                    val attributes = buildAttributes()
                    val audioManager = appContext.getSystemService(AudioManager::class.java)
                    requestFocus(audioManager, attributes)
                    val track = buildTrack(attributes, pcm)
                    synchronized(lock) { activeTrack = track }
                    track.write(pcm, 0, pcm.size)
                    track.play()
                    val startedAt = SystemClock.elapsedRealtime()
                    while (
                        token == requestSeq.get() &&
                        SystemClock.elapsedRealtime() - startedAt < durationMs + 40L
                    ) {
                        Thread.sleep(20L)
                    }
                    releaseTrack(track)
                    synchronized(lock) {
                        if (activeTrack === track) activeTrack = null
                    }
                    if (token == requestSeq.get()) {
                        mainHandler.postDelayed(abandonFocusRunnable, FOCUS_RELEASE_DELAY_MS)
                    }
                } catch (_: Throwable) {
                    synchronized(lock) {
                        activeTrack?.let { releaseTrack(it) }
                        activeTrack = null
                    }
                    if (token == requestSeq.get()) {
                        fallbackTone(appContext, kind)
                        mainHandler.postDelayed(abandonFocusRunnable, 1100L)
                    }
                }
            }
        } catch (_: Throwable) {
            fallbackTone(appContext, kind)
            mainHandler.postDelayed(abandonFocusRunnable, 1100L)
        }
    }

    private fun buildAttributes(): AudioAttributes =
        AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()

    private fun buildTrack(attributes: AudioAttributes, pcm: ShortArray): AudioTrack {
        val format = AudioFormat.Builder()
            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
            .setSampleRate(SAMPLE_RATE)
            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
            .build()
        return AudioTrack.Builder()
            .setAudioAttributes(attributes)
            .setAudioFormat(format)
            .setTransferMode(AudioTrack.MODE_STATIC)
            .setBufferSizeInBytes(pcm.size * 2)
            .build()
    }

    /** 16-bit mono PCM: fundamental + 2nd harmonic, 8 ms fade-in, 50% sustain, soft release decay. */
    private fun synthesize(kind: String): ShortArray {
        val segments = when (kind) {
            "crit" -> listOf(
                Segment(880.0, 160),
                Segment(0.0, 70),
                Segment(1046.5, 240),
            )
            "ready" -> listOf(
                Segment(523.25, 120),
                Segment(0.0, 30),
                Segment(783.99, 240),
            )
            else -> listOf(Segment(659.25, 240))
        }
        val fundamentalMix = 0.78
        val harmonicMix = 0.22
        val totalSamples = segments.sumOf { it.durationMs * SAMPLE_RATE / 1000 }
        val pcm = ShortArray(totalSamples)
        var offset = 0
        for (segment in segments) {
            val count = segment.durationMs * SAMPLE_RATE / 1000
            if (segment.freqHz > 0.0 && count > 0) {
                val fadeInSamples = max(1, FADE_IN_MS * SAMPLE_RATE / 1000)
                val sustainEnd = max(fadeInSamples, (count * SUSTAIN_RATIO).toInt())
                val releaseSpan = max(1, count - sustainEnd)
                for (i in 0 until count) {
                    val t = i.toDouble() / SAMPLE_RATE
                    val wave =
                        sin(2.0 * PI * segment.freqHz * t) * fundamentalMix +
                            sin(2.0 * PI * segment.freqHz * 2.0 * t) * harmonicMix
                    val attack = if (i < fadeInSamples) i.toDouble() / fadeInSamples else 1.0
                    val decay = if (i < sustainEnd) {
                        1.0
                    } else {
                        exp(-RELEASE_DECAY * (i - sustainEnd).toDouble() / releaseSpan)
                    }
                    val sample = wave * attack * decay * MASTER_GAIN * Short.MAX_VALUE
                    pcm[offset + i] = sample.roundToInt().coerceIn(-32768, 32767).toShort()
                }
            }
            offset += count
        }
        return pcm
    }

    private fun requestFocus(audioManager: AudioManager?, attributes: AudioAttributes) {
        if (audioManager == null) return
        try {
            synchronized(lock) {
                activeAudioManager = audioManager
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    val request = focusRequest ?: AudioFocusRequest.Builder(
                        AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK
                    )
                        .setAudioAttributes(attributes)
                        .setWillPauseWhenDucked(false)
                        .setAcceptsDelayedFocusGain(false)
                        .setOnAudioFocusChangeListener { }
                        .build()
                        .also { focusRequest = it }
                    audioManager.requestAudioFocus(request)
                } else {
                    @Suppress("DEPRECATION")
                    val listener = AudioManager.OnAudioFocusChangeListener { }
                    legacyFocusListener = listener
                    @Suppress("DEPRECATION")
                    audioManager.requestAudioFocus(
                        listener,
                        AudioManager.STREAM_MUSIC,
                        AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK,
                    )
                }
            }
        } catch (_: Throwable) {
            // Sound still plays without ducking music.
        }
    }

    private fun abandonFocus() {
        try {
            synchronized(lock) {
                val audioManager = activeAudioManager ?: return
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    focusRequest?.let { audioManager.abandonAudioFocusRequest(it) }
                } else {
                    legacyFocusListener?.let { listener ->
                        @Suppress("DEPRECATION")
                        audioManager.abandonAudioFocus(listener)
                    }
                }
                focusRequest = null
                legacyFocusListener = null
            }
        } catch (_: Throwable) {
            // Nothing to release.
        }
    }

    private fun fallbackTone(context: Context, kind: String) {
        try {
            val generator = ToneGenerator(AudioManager.STREAM_MUSIC, 100)
            if (kind == "crit") {
                generator.startTone(ToneGenerator.TONE_PROP_BEEP2, 160)
                mainHandler.postDelayed(
                    { runCatching { generator.startTone(ToneGenerator.TONE_PROP_BEEP2, 240) } },
                    230L,
                )
                mainHandler.postDelayed({ runCatching { generator.release() } }, 560L)
            } else if (kind == "ready") {
                generator.startTone(ToneGenerator.TONE_PROP_ACK, 320)
                mainHandler.postDelayed({ runCatching { generator.release() } }, 420L)
            } else {
                generator.startTone(ToneGenerator.TONE_PROP_BEEP, 240)
                mainHandler.postDelayed({ runCatching { generator.release() } }, 320L)
            }
        } catch (_: Throwable) {
            // Audio subsystem unavailable; fail silently.
        }
    }

    private fun releaseTrack(track: AudioTrack) {
        runCatching {
            if (track.playState == AudioTrack.PLAYSTATE_PLAYING) {
                track.stop()
            }
        }
        runCatching { track.release() }
    }
}
