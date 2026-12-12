package app.tiltkey

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class HidTest {
    @Test fun lettersAndShift() {
        assertEquals(Pair(0x04, false), Hid.char('a'))
        assertEquals(Pair(0x04, true), Hid.char('A'))
        assertEquals(Pair(0x1F, true), Hid.char('@'))
    }

    @Test fun namedKeys() {
        assertEquals(0x3A, Hid.key("f1"))
        assertEquals(0x45, Hid.key("f12"))
        assertEquals(0x09, Hid.key("f"))
    }

    @Test fun unsupportedCharacters() = assertNull(Hid.char('é'))
}
