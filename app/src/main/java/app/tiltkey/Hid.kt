package app.tiltkey

/** One Bluetooth device that is a keyboard (1), mouse (2), gamepad (3) and media remote (4). */
object Hid {
    const val KEYBOARD = 1
    const val MOUSE = 2
    const val GAMEPAD = 3
    const val MEDIA = 4

    private fun bytes(hex: String) = hex.trim().split(Regex("\\s+")).map { it.toInt(16).toByte() }.toByteArray()

    val descriptor = bytes("""
        05 01 09 06 A1 01 85 01
        05 07 19 E0 29 E7 15 00 25 01 75 01 95 08 81 02
        75 08 95 01 81 01
        19 00 29 73 15 00 25 73 75 08 95 06 81 00
        C0
        05 01 09 02 A1 01 85 02 09 01 A1 00
        05 09 19 01 29 03 15 00 25 01 75 01 95 03 81 02
        75 05 95 01 81 01
        05 01 09 30 09 31 09 38 15 81 25 7F 75 08 95 03 81 06
        05 0C 0A 38 02 95 01 81 06
        C0 C0
        05 01 09 05 A1 01 85 03
        05 09 19 01 29 10 15 00 25 01 75 01 95 10 81 02
        05 01 09 39 15 00 25 07 35 00 46 3B 01 65 14 75 04 95 01 81 42
        65 00 75 04 95 01 81 01
        09 30 09 31 09 32 09 35 15 81 25 7F 35 00 45 00 75 08 95 04 81 02
        C0
        05 0C 09 01 A1 01 85 04
        15 00 26 FF 03 19 00 2A FF 03 75 10 95 01 81 00
        C0
    """)

    val modifiers = mapOf("ctrl" to 0x01, "shift" to 0x02, "alt" to 0x04, "cmd" to 0x08, "win" to 0x08)

    val media = mapOf("play" to 0xCD, "next" to 0xB5, "prev" to 0xB6, "mute" to 0xE2,
        "volup" to 0xE9, "voldown" to 0xEA)

    private val named = mapOf(
        "enter" to 0x28, "esc" to 0x29, "backspace" to 0x2A, "tab" to 0x2B, "space" to 0x2C,
        "home" to 0x4A, "pgup" to 0x4B, "delete" to 0x4C, "end" to 0x4D, "pgdn" to 0x4E,
        "caps" to 0x39, "prtsc" to 0x46, "insert" to 0x49, "right" to 0x4F, "left" to 0x50, "down" to 0x51, "up" to 0x52)

    // US keyboard layout: plain and shifted characters for usages 0x2D to 0x38.
    private const val PLAIN = "-=[]\\#;'`,./"
    private const val SHIFTED = "_+{}|~:\"~<>?"

    /** Returns (usage, needs shift), or null if this layout cannot type it. */
    fun char(c: Char): Pair<Int, Boolean>? {
        if (c in 'a'..'z') return Pair(0x04 + (c - 'a'), false)
        if (c in 'A'..'Z') return Pair(0x04 + (c - 'A'), true)
        if (c in '1'..'9') return Pair(0x1E + (c - '1'), false)
        if (c == '0') return Pair(0x27, false)
        val shiftedDigit = "!@#$%^&*()".indexOf(c)
        if (shiftedDigit >= 0) return Pair(0x1E + shiftedDigit, true)
        if (c == ' ') return Pair(0x2C, false)
        if (c == '\n') return Pair(0x28, false)
        if (c == '\t') return Pair(0x2B, false)
        if (c == '`') return Pair(0x35, false)
        if (c == '~') return Pair(0x35, true)
        val plain = PLAIN.indexOf(c)
        if (plain >= 0 && c != '#') return Pair(0x2D + plain, false)
        val shifted = SHIFTED.indexOf(c)
        if (shifted >= 0) return Pair(0x2D + shifted, true)
        return null
    }

    fun key(name: String): Int? {
        named[name]?.let { return it }
        if (name.length == 1) return char(name[0].lowercaseChar())?.first
        val f = name.removePrefix("f").toIntOrNull()
        return if (name.startsWith("f") && f != null && f in 1..12) 0x39 + f else null
    }
}
