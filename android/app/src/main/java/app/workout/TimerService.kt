package app.workout

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import org.json.JSONObject

/**
 * Runs during a gym day: shows what is going on in a notification and plays the dings at the right moment,
 * also with the phone locked. The page decides everything and sends its state on every change.
 */
class TimerService : Service() {
    private val clock = Handler(Looper.getMainLooper())
    private var wake: PowerManager.WakeLock? = null
    private var now = JSONObject()

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        me = this
        getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(CHANNEL, "Workout in progress", NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) })
        wake = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "workout:rest").apply { setReferenceCounted(false) }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, id: Int): Int {
        val text = intent?.getStringExtra("state") ?: prefs(this).getString("state", null)
        val state = try { JSONObject(text ?: "{}") } catch (e: Exception) { JSONObject() }
        val end = state.optLong("end")
        apply(state)
        // The backup alarm, or a restart after Android killed us: ding if the rest ended just now and nobody did.
        if (state.optBoolean("on") && end > 0 && System.currentTimeMillis() - end in 0..60_000) over(state, end)
        if (!state.optBoolean("on")) stopSelf()
        return START_STICKY
    }

    fun apply(state: JSONObject) {
        now = state
        clock.removeCallbacksAndMessages(null)
        val end = state.optLong("end")
        val left = end - System.currentTimeMillis()
        if (state.optBoolean("on") && left > 0) {
            wake?.acquire(left + 10_000)       // keep the processor on until the ding, and no longer
            if (state.optBoolean("warn") && state.optLong("total") > 15) at(end - 10_000) { Sound.ding(this, state, true) }
            if (state.optBoolean("count")) for (s in 3 downTo 1) at(end - s * 1000L) { Sound.ding(this, state, true) }
            at(end) { over(state, end) }
            alarm(end)
        } else {
            alarm(0)
            if (wake?.isHeld == true) wake?.release()
        }
        show(left <= 0 && end > 0)
    }

    /** The rest is over. Runs from the clock or from the backup alarm, whichever is first; dings once. */
    private fun over(state: JSONObject, end: Long) {
        if (prefs(this).getLong("dinged", 0) != end) {
            prefs(this).edit().putLong("dinged", end).apply()
            if (state.optBoolean("go")) Sound.ding(this, state, false)
        }
        show(true)
    }

    /** A system alarm just after the end of the rest: it starts us again even if Android killed the app. */
    private fun alarm(end: Long) {
        val am = getSystemService(AlarmManager::class.java)
        val go = PendingIntent.getForegroundService(this, 2, Intent(this, TimerService::class.java), PendingIntent.FLAG_IMMUTABLE)
        try {
            if (end > 0) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, end + 400, go) else am.cancel(go)
        } catch (e: SecurityException) { android.util.Log.w("workout", "no exact alarms", e) }
    }

    private fun at(time: Long, f: () -> Unit) {
        val d = time - System.currentTimeMillis()
        if (d > 0) clock.postDelayed(f, d)
    }

    private fun show(over: Boolean) {
        val s = now
        val end = s.optLong("end")
        val up = if (over && s.optBoolean("flow")) end else s.optLong("up")
        val b = Notification.Builder(this, CHANNEL).setSmallIcon(R.drawable.ic_note).setOngoing(true).setOnlyAlertOnce(true)
            .setContentTitle(s.optString("title", "workout"))
            .setContentText(if (!over) s.optString("text") else if (s.optBoolean("flow")) "Rest is over, set running" else "Rest is over")
            .setVisibility(Notification.VISIBILITY_PUBLIC).setCategory(Notification.CATEGORY_STOPWATCH).setColor(0xFF5A7300.toInt())
            .setContentIntent(PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE))
        val time = if (!over && end > 0) end else up
        b.setShowWhen(time > 0)
        if (time > 0) b.setWhen(time).setUsesChronometer(true).setChronometerCountDown(!over && end > 0)
        if (Build.VERSION.SDK_INT >= 31) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
        try {
            if (Build.VERSION.SDK_INT >= 34) startForeground(1, b.build(), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
            else startForeground(1, b.build())
        } catch (e: Exception) { android.util.Log.w("workout", "no notification", e) }
    }

    override fun onDestroy() {
        me = null
        alarm(0)
        clock.removeCallbacksAndMessages(null)
        if (wake?.isHeld == true) wake?.release()
        super.onDestroy()
    }

    companion object {
        private const val CHANNEL = "workout"
        private var me: TimerService? = null
        private fun prefs(c: Context) = c.getSharedPreferences("timer", MODE_PRIVATE)

        fun update(c: Context, text: String) {
            val state = try { JSONObject(text) } catch (e: Exception) { return }
            prefs(c).edit().putString("state", text).apply()
            val running = me
            if (!state.optBoolean("on")) { c.stopService(Intent(c, TimerService::class.java)); return }
            if (running != null) running.apply(state)
            else try { c.startForegroundService(Intent(c, TimerService::class.java).putExtra("state", text)) } catch (e: Exception) { android.util.Log.w("workout", "timer not started", e) }
        }
    }
}
