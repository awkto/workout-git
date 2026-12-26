package app.workout

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.os.VibrationEffect
import android.os.Vibrator
import org.json.JSONObject
import kotlin.concurrent.thread
import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.sin

/** The dings, made from tones. They use the media volume, so they reach headphones along with the music. */
object Sound {
    private const val RATE = 44100
    private class Tone(val hz: Double, val at: Double, val len: Double, val gain: Double, val square: Boolean = false)

    private fun tones(name: String, small: Boolean): List<Tone> = when {
        small -> listOf(Tone(880.0, 0.0, .12, .5))
        name == "Beeps" -> listOf(0.0, .18, .36).map { Tone(1000.0, it, .13, .4, true) }
        name == "Wood block" -> listOf(0.0, .2, .4).flatMap { listOf(Tone(820.0, it, .09, .7), Tone(1230.0, it, .05, .3)) }
        name == "Low gong" -> listOf(Tone(196.0, 0.0, 2.4, .55), Tone(294.0, 0.0, 1.8, .28), Tone(523.0, 0.0, 1.0, .14))
        else -> listOf(0.0, .45).flatMap { listOf(Tone(1320.0, it, 1.2, .5), Tone(2640.0, it, .7, .2), Tone(3960.0, it, .4, .1)) }
    }

    fun ding(context: Context, o: JSONObject, small: Boolean) {
        if (o.optBoolean("vib") && !small) try {
            @Suppress("DEPRECATION")
            (context.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator).vibrate(
                VibrationEffect.createWaveform(longArrayOf(0, 200, 90, 200), -1),
                AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build())
        } catch (_: Exception) {}
        val vol = o.optInt("vol", 70) / 100.0
        if (o.optString("snd") == "Off" || vol <= 0) return
        thread { try { play(context, tones(o.optString("snd"), small), vol, o.optString("music") == "lower") } catch (_: Exception) {} }
    }

    private fun play(context: Context, list: List<Tone>, vol: Double, duck: Boolean) {
        val pcm = ShortArray(((list.maxOf { it.at + it.len } + .05) * RATE).toInt())
        for (i in pcm.indices) {
            var v = 0.0
            for (t in list) {
                val x = i.toDouble() / RATE - t.at
                if (x < 0 || x > t.len) continue
                val w = sin(2 * PI * t.hz * x)
                v += t.gain * (if (t.square) (if (w > 0) .6 else -.6) else w) * minOf(1.0, x / .004) * (if (t.square) 1.0 else exp(-5 * x / t.len)) * minOf(1.0, (t.len - x) / .01)
            }
            pcm[i] = (v.coerceIn(-1.0, 1.0) * vol * 32000).toInt().toShort()
        }
        val attrs = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
        val am = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val focus = if (duck) AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK).setAudioAttributes(attrs).build() else null
        focus?.let { am.requestAudioFocus(it) }
        val track = AudioTrack.Builder().setAudioAttributes(attrs).setTransferMode(AudioTrack.MODE_STATIC)
            .setAudioFormat(AudioFormat.Builder().setSampleRate(RATE).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
            .setBufferSizeInBytes(pcm.size * 2).build()
        try {
            track.write(pcm, 0, pcm.size)
            track.play()
            Thread.sleep(pcm.size * 1000L / RATE + 150)
        } finally {
            track.release()
            focus?.let { am.abandonAudioFocusRequest(it) }
        }
    }
}
