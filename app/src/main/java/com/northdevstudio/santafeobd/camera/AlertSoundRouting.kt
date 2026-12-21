package com.northdevstudio.santafeobd.camera

/**
 * Pure routing rules for [AlertSoundPlayer]. Kept free of Android audio APIs so the
 * channel profile and SCO/speaker restore decisions can be unit tested on the JVM.
 */
object AlertSoundRouting {
    enum class AudioProfile {
        SONIFICATION,
        VOICE_COMMUNICATION,
    }

    data class RoutingState(
        val previousMode: Int? = null,
        val previousSpeakerphoneOn: Boolean? = null,
        val startedSco: Boolean = false,
        val changedCommunicationDevice: Boolean = false,
    )

    fun audioProfile(channel: CameraSoundChannel): AudioProfile =
        if (channel == CameraSoundChannel.BLUETOOTH) {
            AudioProfile.VOICE_COMMUNICATION
        } else {
            AudioProfile.SONIFICATION
        }

    /** Never force SCO on when Bluetooth is already routed elsewhere (e.g. an active call). */
    fun shouldStartSco(
        channel: CameraSoundChannel,
        scoAlreadyOn: Boolean,
        alreadyOnScoDevice: Boolean = false,
    ): Boolean =
        channel == CameraSoundChannel.BLUETOOTH && !scoAlreadyOn && !alreadyOnScoDevice

    /** Keep an active phone call untouched instead of forcing MODE_IN_COMMUNICATION over MODE_IN_CALL. */
    fun shouldSwitchCommunicationMode(previousMode: Int?, inCallMode: Int): Boolean =
        previousMode != inCallMode

    fun shouldStopSco(routing: RoutingState?): Boolean = routing?.startedSco == true

    fun shouldRestoreMode(routing: RoutingState?): Boolean = routing?.previousMode != null

    fun shouldRestoreSpeakerphone(routing: RoutingState?): Boolean =
        routing?.previousSpeakerphoneOn != null

    fun shouldRestoreCommunicationDevice(routing: RoutingState?): Boolean =
        routing?.changedCommunicationDevice == true
}
