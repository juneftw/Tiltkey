package app.tiltkey

import android.os.Handler
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.roundToInt

/** Turns messages from the screen into HID reports. Use only on [handler]'s thread. */
class Controller(private val handler: Handler, private val send: (Int, ByteArray) -> Unit) {
    private val held = mutableMapOf<String, String>()   // control -> key it presses
    private val mouseButtons = mutableSetOf<String>()
    private val padButtons = mutableSetOf<String>()
    private var map = JSONObject()
    private var asKeys = false
    private val stick = FloatArray(4)                    // lx, ly, rx, ry (y positive = up)
    private var moveX = 0f
    private var moveY = 0f
    private var wheel = 0f
    private var pan = 0f

    private val look = object : Runnable {
        override fun run() {
            if (!asKeys || (abs(stick[2]) < .12f && abs(stick[3]) < .12f)) return
            move(stick[2] * 14, -stick[3] * 14)
            handler.postDelayed(this, 16)
        }
    }

    fun handle(m: JSONObject) {
        val down = m.optBoolean("d")
        when (m.optString("t")) {
            "move" -> move(m.optDouble("x", 0.0).toFloat(), m.optDouble("y", 0.0).toFloat())
            "scroll" -> {
                wheel += m.optDouble("y", 0.0).toFloat().coerceIn(-20f, 20f)
                pan += m.optDouble("x", 0.0).toFloat().coerceIn(-20f, 20f)
                val w = wheel.toInt()
                val p = pan.toInt()
                wheel -= w
                pan -= p
                if (w != 0 || p != 0) mouse(0, 0, w, p)
            }
            "mouse" -> {
                val b = m.optString("b")
                if (down) mouseButtons.add(b) else mouseButtons.remove(b)
                mouse(0, 0, 0, 0)
            }
            "key" -> key("key:" + m.optString("k"), m.optString("k"), down)
            "text" -> type(m.optString("s").take(2000))
            "pad" -> button(m.optString("b"), down)
            "trigger" -> button(m.optString("s"), down)
            "stick" -> stick(m.optString("s") == "l",
                m.optDouble("x", 0.0).toFloat(), m.optDouble("y", 0.0).toFloat())
            "map" -> {
                release()
                map = m.optJSONObject("map") ?: JSONObject()
                asKeys = m.optBoolean("asKeys")
            }
            "release" -> release()
        }
    }

    private fun move(x: Float, y: Float) {
        moveX += x.coerceIn(-400f, 400f)
        moveY += y.coerceIn(-400f, 400f)
        var ix = moveX.toInt()
        var iy = moveY.toInt()
        moveX -= ix
        moveY -= iy
        while (ix != 0 || iy != 0) {          // one report carries at most 127
            val sx = ix.coerceIn(-127, 127)
            val sy = iy.coerceIn(-127, 127)
            mouse(sx, sy, 0, 0)
            ix -= sx
            iy -= sy
        }
    }

    private fun mouse(x: Int, y: Int, w: Int, p: Int) {
        var b = 0
        if ("left" in mouseButtons) b = b or 1
        if ("right" in mouseButtons) b = b or 2
        if ("middle" in mouseButtons) b = b or 4
        send(Hid.MOUSE, byteArrayOf(b.toByte(), x.toByte(), y.toByte(), w.toByte(), p.toByte()))
    }

    private fun key(control: String, name: String, down: Boolean) {
        Hid.media[name]?.let { usage ->
            val v = if (down) usage else 0
            send(Hid.MEDIA, byteArrayOf(v.toByte(), (v shr 8).toByte()))
            return
        }
        if (down) held[control] = name else held.remove(control)
        keyboard()
    }

    private fun keyboard(extraKey: Int = 0, extraModifiers: Int = 0) {
        val report = ByteArray(8)
        var mods = extraModifiers
        val keys = linkedSetOf<Int>()
        for (name in held.values) {
            val mod = Hid.modifiers[name]
            if (mod != null) mods = mods or mod else Hid.key(name)?.let { keys.add(it) }
        }
        if (extraKey != 0) keys.add(extraKey)
        report[0] = mods.toByte()
        keys.take(6).forEachIndexed { i, k -> report[2 + i] = k.toByte() }
        send(Hid.KEYBOARD, report)
    }

    private fun type(text: String) {
        for (c in text) {
            val (usage, shift) = Hid.char(c) ?: continue
            keyboard(usage, if (shift) 0x02 else 0)
            Thread.sleep(8)
            keyboard()
            Thread.sleep(8)
        }
    }

    private fun mapped(control: String, down: Boolean) {
        val id = "map:$control"
        if (down) {
            val name = map.optString(control)
            if (name.isNotEmpty() && id !in held) key(id, name, true)
        } else {
            val name = held[id] ?: return
            key(id, name, false)
        }
    }

    private fun button(name: String, down: Boolean) {
        if (asKeys) return mapped(name, down)
        if (down) padButtons.add(name) else padButtons.remove(name)
        gamepad()
    }

    private fun stick(left: Boolean, x: Float, y: Float) {
        val i = if (left) 0 else 2
        stick[i] = x.coerceIn(-1f, 1f)
        stick[i + 1] = y.coerceIn(-1f, 1f)
        if (!asKeys) return gamepad()
        if (left) {
            mapped("LS_UP", y > .4f)
            mapped("LS_DOWN", y < -.4f)
            mapped("LS_LEFT", x < -.4f)
            mapped("LS_RIGHT", x > .4f)
        } else {
            handler.removeCallbacks(look)
            look.run()
        }
    }

    private fun gamepad() {
        // Button positions follow the order Android and Linux expect.
        val bits = mapOf("A" to 0, "B" to 1, "X" to 3, "Y" to 4, "LB" to 6, "RB" to 7,
            "LT" to 8, "RT" to 9, "BACK" to 10, "START" to 11,
            "HOME" to 12, "L3" to 13, "R3" to 14)
        var b = 0
        for (name in padButtons) bits[name]?.let { b = b or (1 shl it) }
        val dx = (if ("RIGHT" in padButtons) 1 else 0) - (if ("LEFT" in padButtons) 1 else 0)
        val dy = (if ("DOWN" in padButtons) 1 else 0) - (if ("UP" in padButtons) 1 else 0)
        // Hat: 0 is up, then clockwise. 8 means centred.
        val hat = when {
            dx == 0 && dy == -1 -> 0
            dx == 1 && dy == -1 -> 1
            dx == 1 && dy == 0 -> 2
            dx == 1 && dy == 1 -> 3
            dx == 0 && dy == 1 -> 4
            dx == -1 && dy == 1 -> 5
            dx == -1 && dy == 0 -> 6
            dx == -1 && dy == -1 -> 7
            else -> 8
        }
        fun axis(v: Float) = (v * 127).roundToInt().toByte()
        send(Hid.GAMEPAD, byteArrayOf(b.toByte(), (b shr 8).toByte(), hat.toByte(),
            axis(stick[0]), axis(-stick[1]), axis(stick[2]), axis(-stick[3])))
    }

    /** Lets go of everything so nothing stays stuck on the other device. */
    fun release() {
        handler.removeCallbacks(look)
        held.clear()
        mouseButtons.clear()
        padButtons.clear()
        stick.fill(0f)
        keyboard()
        mouse(0, 0, 0, 0)
        gamepad()
        send(Hid.MEDIA, byteArrayOf(0, 0))
    }
}
