package com.northdevstudio.santafeobd.camera

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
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
 * Synthesized alert cues for camera zones and hazards (no audio assets, no voice).
 * Plays independently of WebView visibility, honors volume, optional transient ducking and
 * output-channel routing (default / Bluetooth SCO / built-in speaker) on a best-effort basis.
 */
object AlertSoundPlayer {
    private const val SAMPLE_RATE = 44100
    private const val FADE_IN_MS = 8
    private const val FOCUS_RELEASE_DELAY_MS = 500L
    private const val MASTER_GAIN = 0.9
    private const val SUSTAIN_RATIO = 0.5
    private const val RELEASE_DECAY = 1.7

    private data class Segment(val freqHz: Double, val durationMs: Int)

    private enum class CuePattern {
        TEST,
        CAMERA_IN_ZONE,
        OVERSPEED_ALERT,
        OVERSPEED_REPEAT,
        HAZARD,
    }

    private data class ActiveRouting(
        val state: AlertSoundRouting.RoutingState,
        val previousCommunicationDevice: AudioDeviceInfo? = null,
    )

    private val mainHandler = Handler(Looper.getMainLooper())
    private val executor = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "alert-sound").apply { isDaemon = true }
    }
    private val lock = Any()
    private val requestSeq = AtomicInteger(0)

    private var activeTrack: AudioTrack? = null
    private var activeAudioManager: AudioManager? = null
    private var focusRequest: AudioFocusRequest? = null

    private val abandonFocusRunnable = Runnable { abandonFocus() }

    fun playCue(context: Context, cue: CameraSoundCue, settings: CameraSettings) {
        val pattern = when (cue) {
            CameraSoundCue.CAMERA_IN_ZONE -> CuePattern.CAMERA_IN_ZONE
            CameraSoundCue.OVERSPEED_ALERT -> CuePattern.OVERSPEED_ALERT
            CameraSoundCue.OVERSPEED_REPEAT -> CuePattern.OVERSPEED_REPEAT
            CameraSoundCue.HAZARD -> CuePattern.HAZARD
            CameraSoundCue.NONE -> return
        }
        playPattern(context.applicationContext, pattern, settings)
    }

    fun playTest(context: Context, scenario: CameraSoundTestScenario, settings: CameraSettings) {
        val pattern = when (scenario) {
            CameraSoundTestScenario.TEST -> CuePattern.TEST
            CameraSoundTestScenario.CAMERA_IN_ZONE -> CuePattern.CAMERA_IN_ZONE
            CameraSoundTestScenario.OVERSPEED -> CuePattern.OVERSPEED_ALERT
            CameraSoundTestScenario.HAZARD -> CuePattern.HAZARD
        }
        playPattern(context.applicationContext, pattern, settings)
    }

    fun cancel() {
        requestSeq.incrementAndGet()
        synchronized(lock) {
            mainHandler.removeCallbacks(abandonFocusRunnable)
            activeTrack?.let { releaseTrack(it) }
            activeTrack = null
        }
        abandonFocus()
    }

    private fun playPattern(
        appContext: Context,
        pattern: CuePattern,
        settings: CameraSettings,
    ) {
        val volumePercent = settings.soundVolumePercent.coerceIn(0, 100)
        if (volumePercent <= 0) return
        val token = requestSeq.incrementAndGet()
        val duckMusic = settings.soundDuckMusic
        val channel = settings.soundChannel
        try {
            executor.execute {
                var audioManager: AudioManager? = null
                var routing: ActiveRouting? = null
                var track: AudioTrack? = null
                var started = false
                var fallback = false
                try {
                    synchronized(lock) {
                        mainHandler.removeCallbacks(abandonFocusRunnable)
                    }
                    val pcm = synthesize(pattern, volumePercent)
                    if (token != requestSeq.get()) return@execute
                    val durationMs = pcm.size * 1000L / SAMPLE_RATE
                    val attributes = buildAttributes(channel)
                    audioManager = appContext.getSystemService(AudioManager::class.java)
                    if (duckMusic) {
                        requestFocus(audioManager, attributes)
                    } else {
                        abandonFocus()
                    }
                    if (token != requestSeq.get()) return@execute
                    routing = beginRouting(appContext, audioManager, channel, token)
                    if (token != requestSeq.get()) return@execute
                    val preferredDevice = preferredDeviceFor(audioManager, channel)
                    val built = buildTrack(attributes, pcm, preferredDevice)
                    track = built
                    synchronized(lock) {
                        if (token == requestSeq.get()) {
                            activeTrack = built
                            started = true
                            built.write(pcm, 0, pcm.size)
                            built.play()
                        }
                    }
                    if (!started) return@execute
                    val startedAt = SystemClock.elapsedRealtime()
                    while (
                        token == requestSeq.get() &&
                        SystemClock.elapsedRealtime() - startedAt < durationMs + 40L
                    ) {
                        Thread.sleep(20L)
                    }
                } catch (_: Throwable) {
                    if (token == requestSeq.get()) {
                        fallback = true
                    }
                } finally {
                    synchronized(lock) {
                        if (activeTrack === track) {
                            activeTrack = null
                            track?.let { releaseTrack(it) }
                            track = null
                        } else if (track != null && !started) {
                            track?.let { releaseTrack(it) }
                            track = null
                        }
                    }
                    if (fallback) {
                        fallbackTone(pattern, volumePercent, channel)
                        runCatching { Thread.sleep(fallbackHoldMs(pattern)) }
                    }
                    restoreRouting(audioManager, routing)
                    if (duckMusic) {
                        mainHandler.postDelayed(abandonFocusRunnable, FOCUS_RELEASE_DELAY_MS)
                    }
                }
            }
        } catch (_: Throwable) {
            fallbackTone(pattern, volumePercent, channel)
        }
    }

    private fun buildAttributes(channel: CameraSoundChannel): AudioAttributes {
        val builder = AudioAttributes.Builder()
        if (AlertSoundRouting.audioProfile(channel) == AlertSoundRouting.AudioProfile.VOICE_COMMUNICATION) {
            builder
                .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
        } else {
            builder
                .setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        }
        return builder.build()
    }

    private fun buildTrack(
        attributes: AudioAttributes,
        pcm: ShortArray,
        preferredDevice: AudioDeviceInfo?,
    ): AudioTrack {
        val format = AudioFormat.Builder()
            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
            .setSampleRate(SAMPLE_RATE)
            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
            .build()
        val track = AudioTrack.Builder()
            .setAudioAttributes(attributes)
            .setAudioFormat(format)
            .setTransferMode(AudioTrack.MODE_STATIC)
            .setBufferSizeInBytes(pcm.size * 2)
            .build()
        if (preferredDevice != null) {
            runCatching { track.setPreferredDevice(preferredDevice) }
        }
        return track
    }

    private fun preferredDeviceFor(
        audioManager: AudioManager?,
        channel: CameraSoundChannel,
    ): AudioDeviceInfo? {
        val wantedType = when (channel) {
            CameraSoundChannel.MAIN -> return null
            CameraSoundChannel.BLUETOOTH -> AudioDeviceInfo.TYPE_BLUETOOTH_SCO
            CameraSoundChannel.SPEAKER -> AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
        }
        return runCatching {
            audioManager?.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
                ?.firstOrNull { it.type == wantedType }
        }.getOrNull()
    }

    @Suppress("DEPRECATION")
    private fun beginRouting(
        context: Context,
        audioManager: AudioManager?,
        channel: CameraSoundChannel,
        token: Int,
    ): ActiveRouting? {
        if (audioManager == null) return null
        return when (channel) {
            CameraSoundChannel.MAIN -> null
            CameraSoundChannel.SPEAKER -> {
                val previousSpeaker = runCatching { audioManager.isSpeakerphoneOn }.getOrNull()
                if (preferredDeviceFor(audioManager, channel) == null && previousSpeaker == false) {
                    runCatching { audioManager.isSpeakerphoneOn = true }
                    ActiveRouting(
                        AlertSoundRouting.RoutingState(previousSpeakerphoneOn = previousSpeaker),
                    )
                } else {
                    null
                }
            }

            CameraSoundChannel.BLUETOOTH -> {
                val previousMode = runCatching { audioManager.mode }.getOrNull()
                val previousScoOn = runCatching { audioManager.isBluetoothScoOn }.getOrDefault(false)
                val switchMode = AlertSoundRouting.shouldSwitchCommunicationMode(
                    previousMode = previousMode,
                    inCallMode = AudioManager.MODE_IN_CALL,
                )
                if (switchMode) {
                    runCatching { audioManager.mode = AudioManager.MODE_IN_COMMUNICATION }
                }

                var previousCommDevice: AudioDeviceInfo? = null
                var changedCommDevice = false
                var alreadyOnScoDevice = false
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && hasBluetoothConnect(context)) {
                    val scoDevice = runCatching {
                        audioManager.availableCommunicationDevices
                            .firstOrNull { it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO }
                    }.getOrNull()
                    val currentComm = runCatching { audioManager.communicationDevice }.getOrNull()
                    alreadyOnScoDevice = currentComm?.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO
                    if (scoDevice != null && !alreadyOnScoDevice) {
                        previousCommDevice = currentComm
                        changedCommDevice = runCatching { audioManager.setCommunicationDevice(scoDevice) }
                            .getOrDefault(false)
                    }
                }

                var startedSco = false
                if (changedCommDevice) {
                    val deadline = SystemClock.elapsedRealtime() + SCO_CONNECT_TIMEOUT_MS
                    while (
                        token == requestSeq.get() &&
                        SystemClock.elapsedRealtime() < deadline &&
                        runCatching { audioManager.communicationDevice?.type }.getOrNull() != AudioDeviceInfo.TYPE_BLUETOOTH_SCO
                    ) {
                        Thread.sleep(25L)
                    }
                } else if (AlertSoundRouting.shouldStartSco(channel, previousScoOn, alreadyOnScoDevice)) {
                    startedSco = runCatching { audioManager.startBluetoothSco() }.isSuccess
                    if (startedSco) {
                        val deadline = SystemClock.elapsedRealtime() + SCO_CONNECT_TIMEOUT_MS
                        while (
                            token == requestSeq.get() &&
                            SystemClock.elapsedRealtime() < deadline &&
                            runCatching { audioManager.isBluetoothScoOn }.getOrDefault(false).not()
                        ) {
                            Thread.sleep(25L)
                        }
                    }
                }

                ActiveRouting(
                    state = AlertSoundRouting.RoutingState(
                        previousMode = if (switchMode) previousMode else null,
                        startedSco = startedSco,
                        changedCommunicationDevice = changedCommDevice,
                    ),
                    previousCommunicationDevice = previousCommDevice,
                )
            }
        }
    }

    private fun hasBluetoothConnect(context: Context): Boolean =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            context.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) ==
                PackageManager.PERMISSION_GRANTED
        } else {
            true
        }

    @Suppress("DEPRECATION")
    private fun restoreRouting(audioManager: AudioManager?, routing: ActiveRouting?) {
        if (audioManager == null || routing == null) return
        val state = routing.state
        if (AlertSoundRouting.shouldRestoreCommunicationDevice(state)) {
            val previous = routing.previousCommunicationDevice
            if (previous != null) {
                runCatching { audioManager.setCommunicationDevice(previous) }
            } else {
                runCatching { audioManager.clearCommunicationDevice() }
            }
        }
        if (AlertSoundRouting.shouldStopSco(state)) {
            runCatching { audioManager.stopBluetoothSco() }
            runCatching { audioManager.isBluetoothScoOn = false }
        }
        if (AlertSoundRouting.shouldRestoreSpeakerphone(state)) {
            state.previousSpeakerphoneOn?.let { previous ->
                runCatching { audioManager.isSpeakerphoneOn = previous }
            }
        }
        if (AlertSoundRouting.shouldRestoreMode(state)) {
            state.previousMode?.let { previous ->
                runCatching { audioManager.mode = previous }
            }
        }
    }

    /** 16-bit mono PCM: fundamental + 2nd harmonic, short fade-in, soft exponential decay. */
    private fun synthesize(pattern: CuePattern, volumePercent: Int): ShortArray {
        val segments = when (pattern) {
            CuePattern.TEST -> listOf(Segment(698.46, 180))
            CuePattern.CAMERA_IN_ZONE -> listOf(Segment(880.0, 150))
            CuePattern.OVERSPEED_ALERT -> listOf(
                Segment(1046.5, 120),
                Segment(0.0, 60),
                Segment(1046.5, 120),
                Segment(0.0, 60),
                Segment(1046.5, 140),
            )

            CuePattern.OVERSPEED_REPEAT -> listOf(
                Segment(1046.5, 110),
                Segment(0.0, 55),
                Segment(1046.5, 130),
            )

            CuePattern.HAZARD -> listOf(
                Segment(659.25, 140),
                Segment(0.0, 40),
                Segment(523.25, 200),
            )
        }
        val fundamentalMix = 0.78
        val harmonicMix = 0.22
        val gain = MASTER_GAIN * (volumePercent / 100.0)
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
                    val sample = wave * attack * decay * gain * Short.MAX_VALUE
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
            }
        } catch (_: Throwable) {
            // Sound still plays without ducking music.
        }
    }

    private fun abandonFocus() {
        try {
            synchronized(lock) {
                val audioManager = activeAudioManager ?: return
                focusRequest?.let { audioManager.abandonAudioFocusRequest(it) }
                focusRequest = null
                activeAudioManager = null
            }
        } catch (_: Throwable) {
            // Nothing to release.
        }
    }

    @Suppress("DEPRECATION")
    private fun fallbackTone(
        pattern: CuePattern,
        volumePercent: Int,
        channel: CameraSoundChannel,
    ) {
        try {
            val stream = if (channel == CameraSoundChannel.BLUETOOTH) {
                AudioManager.STREAM_VOICE_CALL
            } else {
                AudioManager.STREAM_MUSIC
            }
            val generator = ToneGenerator(stream, volumePercent.coerceIn(1, 100))
            when (pattern) {
                CuePattern.OVERSPEED_ALERT -> {
                    generator.startTone(ToneGenerator.TONE_PROP_BEEP2, 160)
                    mainHandler.postDelayed(
                        { runCatching { generator.startTone(ToneGenerator.TONE_PROP_BEEP2, 240) } },
                        230L,
                    )
                    mainHandler.postDelayed({ runCatching { generator.release() } }, 560L)
                }

                CuePattern.OVERSPEED_REPEAT -> {
                    generator.startTone(ToneGenerator.TONE_PROP_BEEP2, 200)
                    mainHandler.postDelayed({ runCatching { generator.release() } }, 300L)
                }

                CuePattern.HAZARD -> {
                    generator.startTone(ToneGenerator.TONE_PROP_ACK, 320)
                    mainHandler.postDelayed({ runCatching { generator.release() } }, 420L)
                }

                CuePattern.CAMERA_IN_ZONE, CuePattern.TEST -> {
                    generator.startTone(ToneGenerator.TONE_PROP_BEEP, 240)
                    mainHandler.postDelayed({ runCatching { generator.release() } }, 320L)
                }
            }
        } catch (_: Throwable) {
            // Audio subsystem unavailable; fail silently.
        }
    }

    private fun fallbackHoldMs(pattern: CuePattern): Long = when (pattern) {
        CuePattern.OVERSPEED_ALERT -> 560L
        CuePattern.OVERSPEED_REPEAT -> 300L
        CuePattern.HAZARD -> 420L
        CuePattern.CAMERA_IN_ZONE, CuePattern.TEST -> 320L
    }

    private fun releaseTrack(track: AudioTrack) {
        runCatching {
            if (track.playState == AudioTrack.PLAYSTATE_PLAYING) {
                track.stop()
            }
        }
        runCatching { track.release() }
    }

    private const val SCO_CONNECT_TIMEOUT_MS = 400L
}
