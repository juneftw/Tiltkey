package app.tiltkey

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.util.DisplayMetrics
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.hypot

/** Carries out another device's taps and typing, when the person has switched it on. */
class Receiver : AccessibilityService() {
    companion object {
        @Volatile var instance: Receiver? = null
    }

    private var x = 500f
    private var y = 900f
    private var startX = 0f
    private var startY = 0f
    private var pressedAt = 0L
    private var scrollX = 0f
    private var scrollY = 0f
    private var lastScroll = 0L
    private var cursor: View? = null
    private val wm by lazy { getSystemService(Context.WINDOW_SERVICE) as WindowManager }

    override fun onServiceConnected() { instance = this }
    override fun onAccessibilityEvent(event: AccessibilityEvent?) = Unit
    override fun onInterrupt() = Unit

    override fun onDestroy() {
        show(false)
        instance = null
        super.onDestroy()
    }

    private fun screen(): Pair<Int, Int> {
        val m = DisplayMetrics()
        @Suppress("DEPRECATION")
        wm.defaultDisplay.getRealMetrics(m)
        return Pair(m.widthPixels, m.heightPixels)
    }

    private fun params() = WindowManager.LayoutParams(
        48, 48, WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
        PixelFormat.TRANSLUCENT
    ).also {
        it.gravity = Gravity.TOP or Gravity.LEFT
        it.x = x.toInt() - 24
        it.y = y.toInt() - 24
        if (Build.VERSION.SDK_INT >= 30) it.fitInsetsTypes = 0
    }

    /** The round pointer drawn over other apps. */
    fun show(on: Boolean) {
        if (on && cursor == null) {
            val paint = Paint(Paint.ANTI_ALIAS_FLAG)
            val view = object : View(this) {
                override fun onDraw(canvas: Canvas) {
                    paint.color = Color.BLACK
                    canvas.drawCircle(24f, 24f, 18f, paint)
                    paint.color = Color.rgb(255, 207, 63)
                    canvas.drawCircle(24f, 24f, 13f, paint)
                }
            }
            wm.addView(view, params())
            cursor = view
        } else if (!on) {
            cursor?.let { wm.removeView(it) }
            cursor = null
        }
    }

    private fun place(nx: Float, ny: Float) {
        val (w, h) = screen()
        x = nx.coerceIn(1f, w - 2f)
        y = ny.coerceIn(1f, h - 2f)
        cursor?.let { wm.updateViewLayout(it, params()) }
    }

    private fun gesture(fromX: Float, fromY: Float, toX: Float, toY: Float, ms: Long) {
        val (w, h) = screen()
        val path = Path().apply {
            moveTo(fromX, fromY)
            lineTo(toX.coerceIn(1f, w - 2f), toY.coerceIn(1f, h - 2f))
        }
        dispatchGesture(GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0, ms)).build(), null, null)
    }

    /** Must run on the main thread. */
    fun handle(m: JSONObject) {
        val down = m.optBoolean("d")
        when (m.optString("t")) {
            "move" -> place(x + m.optDouble("x", 0.0).toFloat() * 2, y + m.optDouble("y", 0.0).toFloat() * 2)
            "recenter" -> screen().let { place(it.first / 2f, it.second / 2f) }
            "mouse" -> when (m.optString("b")) {
                "left" -> if (down) {
                    startX = x
                    startY = y
                    pressedAt = SystemClock.uptimeMillis()
                } else if (pressedAt > 0) {
                    val held = (SystemClock.uptimeMillis() - pressedAt).coerceIn(40L, 1500L)
                    // Holding the button while moving is a drag.
                    if (hypot(x - startX, y - startY) > 20) gesture(startX, startY, x, y, held.coerceAtLeast(200L))
                    else gesture(x, y, x, y, held)
                    pressedAt = 0
                }
                "right" -> if (down) gesture(x, y, x, y, 700)
                "middle" -> if (down) performGlobalAction(GLOBAL_ACTION_HOME)
            }
            "scroll" -> {
                scrollX += m.optDouble("x", 0.0).toFloat()
                scrollY += m.optDouble("y", 0.0).toFloat()
                val now = SystemClock.uptimeMillis()
                if (now - lastScroll > 120 && (abs(scrollX) >= .5f || abs(scrollY) >= .5f)) {
                    gesture(x, y, x - scrollX * 120, y + scrollY * 120, 100)
                    scrollX = 0f
                    scrollY = 0f
                    lastScroll = now
                }
            }
            "pad" -> pad(m.optString("b"), down)
            "text" -> edit { it + m.optString("s") }
            "key" -> key(m.optString("k"), down)
        }
    }

    private fun key(name: String, down: Boolean) {
        val media = mapOf("play" to KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE,
            "next" to KeyEvent.KEYCODE_MEDIA_NEXT, "prev" to KeyEvent.KEYCODE_MEDIA_PREVIOUS)
        media[name]?.let {
            val audio = getSystemService(Context.AUDIO_SERVICE) as AudioManager
            audio.dispatchMediaKeyEvent(KeyEvent(if (down) KeyEvent.ACTION_DOWN else KeyEvent.ACTION_UP, it))
            return
        }
        if (!down) return
        if (navigate(name)) return
        val audio = getSystemService(Context.AUDIO_SERVICE) as AudioManager
        when (name) {
            "volup" -> audio.adjustVolume(AudioManager.ADJUST_RAISE, AudioManager.FLAG_SHOW_UI)
            "voldown" -> audio.adjustVolume(AudioManager.ADJUST_LOWER, AudioManager.FLAG_SHOW_UI)
            "mute" -> audio.adjustVolume(AudioManager.ADJUST_TOGGLE_MUTE, AudioManager.FLAG_SHOW_UI)
            "esc" -> performGlobalAction(GLOBAL_ACTION_BACK)
            "cmd", "win" -> performGlobalAction(GLOBAL_ACTION_HOME)
            "space" -> edit { "$it " }
            "backspace" -> edit { it.dropLast(1) }
            "enter" -> if (Build.VERSION.SDK_INT >= 30) {
                findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
                    ?.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id)
            }
            else -> if (name.length == 1) edit { it + name }
        }
    }

    /** Direction pad, arrow keys and OK. */
    private fun navigate(name: String): Boolean {
        if (name !in listOf("up", "down", "left", "right", "enter")) return false
        val typing = findFocus(AccessibilityNodeInfo.FOCUS_INPUT)?.isEditable == true
        if (name == "enter" && typing) return false        // let Enter submit the text
        if (Build.VERSION.SDK_INT >= 33) {
            performGlobalAction(when (name) {
                "up" -> GLOBAL_ACTION_DPAD_UP
                "down" -> GLOBAL_ACTION_DPAD_DOWN
                "left" -> GLOBAL_ACTION_DPAD_LEFT
                "right" -> GLOBAL_ACTION_DPAD_RIGHT
                else -> GLOBAL_ACTION_DPAD_CENTER
            })
        } else if (packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK)) {
            val node = findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: rootInActiveWindow ?: return true
            val direction = when (name) {
                "up" -> View.FOCUS_UP
                "down" -> View.FOCUS_DOWN
                "left" -> View.FOCUS_LEFT
                "right" -> View.FOCUS_RIGHT
                else -> 0
            }
            if (direction == 0) node.performAction(AccessibilityNodeInfo.ACTION_CLICK)
            else node.focusSearch(direction)?.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
        } else {
            // Older phones: swipe, the way a finger would to move that way.
            val (w, h) = screen()
            val cx = w / 2f
            val cy = h / 2f
            val step = w / 3f
            when (name) {
                "up" -> gesture(cx, cy, cx, cy + step, 120)
                "down" -> gesture(cx, cy, cx, cy - step, 120)
                "left" -> gesture(cx, cy, cx + step, cy, 120)
                "right" -> gesture(cx, cy, cx - step, cy, 120)
                else -> gesture(x, y, x, y, 60)
            }
        }
        return true
    }

    /** A game controller's buttons, turned into what a phone or TV understands. */
    private fun pad(button: String, down: Boolean) {
        if (!down) return
        when (button) {
            "UP", "DOWN", "LEFT", "RIGHT" -> navigate(button.lowercase())
            "A" -> navigate("enter")
            "B", "BACK" -> performGlobalAction(GLOBAL_ACTION_BACK)
            "HOME", "START" -> performGlobalAction(GLOBAL_ACTION_HOME)
        }
    }

    /** Changes the text box that has the focus. Text is added at the end. */
    private fun edit(change: (String) -> String) {
        val node = findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return
        if (node.isPassword) return
        val old = if (node.isShowingHintText) "" else node.text?.toString() ?: ""
        node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, change(old))
        })
    }
}
