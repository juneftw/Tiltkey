<p align="center"><img src="branding/logo.svg" width="120" alt="Tiltkey logo"></p>
<h1 align="center">Tiltkey</h1>
<p align="center">Turn your phone into a mouse, air mouse, keyboard, gamepad and remote.<br>Free and open source.</p>

## Download

| Platform | Download | Install |
|---|---|---|
| Android phone and tablet (9+) | [Tiltkey-android.apk](../../releases/latest/download/Tiltkey-android.apk) | Open the file and allow the installation. |
| Android TV and Google TV | [Tiltkey-tv.apk](../../releases/latest/download/Tiltkey-tv.apk) | Sideload it onto the TV. |
| Windows 10 and 11 | [Tiltkey-windows.exe](../../releases/latest/download/Tiltkey-windows.exe) | Open it. If warned, choose More info > Run anyway. |
| Linux (x86-64, X11) | [Tiltkey-linux.tar.gz](../../releases/latest/download/Tiltkey-linux.tar.gz) | Extract and run `./Tiltkey`. |
| macOS | [Tiltkey-macos.zip](../../releases/latest/download/Tiltkey-macos.zip) | Unzip, open, then allow it under Privacy & Security > Accessibility. |
| iPhone and iPad | No download | Open the Tiltkey web address in Safari, then Share > Add to Home Screen. |

## Pair in three steps

1. Open Tiltkey on the device you want to control. It shows a **6-letter code**.
2. On your phone, tap **Connect > Enter pairing code** and type it.
3. Check that both screens show the same number, then tap **Allow**.

Both devices need internet. They do not need to be on the same Wi-Fi.

On an Android phone, choose **Connect > Let another device control this one**. On a phone or
TV being controlled, turn on Tiltkey under Accessibility. On Android 13+ you may first need
App info > ⋮ > Allow restricted settings.

No internet? The Android app can also connect to computers and many TVs by Bluetooth, with
nothing installed on them.

## What can be controlled

| Target | Mouse | Keyboard | Gamepad | Remote |
|---|---|---|---|---|
| Windows | Yes | Yes | Xbox controller* or keys | Media and slides |
| Linux, macOS | Yes | Yes | As keyboard keys | Media and slides |
| Android phone | Tap, drag, scroll | Basic typing | D-pad, A, B | Back, home, media |
| Android TV | Where the TV allows it | Basic typing | D-pad, A, B | Arrows, OK, back |

\*For the Xbox controller, install the [ViGEmBus driver](https://github.com/nefarius/ViGEmBus/releases) on the
PC, then restart Tiltkey. The driver is no longer maintained. Without it, the D-pad sends arrow keys.

Devices differ, especially TVs. PlayStation, Xbox and Switch are not supported.

## Features

- Touchpad and motion-controlled air mouse with sensitivity, calibration and recenter
- Full keyboard, gamepad with two sticks, media and presentation remote
- Custom colors, sounds, vibration and left-handed layout

## Privacy and safety

Codes are new each time the controlled device starts sharing. Nothing connects until someone
there presses Allow. Messages are encrypted between the two devices; the pairing server only
passes them along. See [SECURITY.md](SECURITY.md).

## Open source

Tiltkey is released under the [MIT License](LICENSE): the apps and the pairing server.
Bug reports and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Status

Early release, not yet tested across a range of devices. Uninstall the previous APK before
installing a newer build.
