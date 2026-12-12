# Tiltkey

<img src="branding/logo.svg" width="128" alt="Tiltkey logo">

An air mouse, keyboard, gamepad and remote for your phone.

## Build the Android app

With Android Studio: open this folder, let it sync, then press Run with your phone plugged in.

Without it: put these files (including the hidden `.github` folder) at the top of a
GitHub repository. Open Actions, wait for "Build Tiltkey", and download
`Tiltkey-apk`. Unzip it on your phone and install the APK.

## Connect by Bluetooth (nothing to install on the other device)

Needs Android 9 or newer. A few phone makers disable the feature this uses.

1. Open Tiltkey and allow Nearby devices.
2. Tap Connect > Pair a new device.
3. On the computer, TV or phone, open Bluetooth settings and pick your phone.
4. Back in Tiltkey, tap Connect and choose that device.

If they were paired before, remove the pairing on both and pair again.
Typing uses the US keyboard layout; emoji and other alphabets are skipped.
The gamepad is a generic one. For games that expect an Xbox controller, use Steam's
controller settings or turn on "Gamepad presses keyboard keys".

## Connect by Wi-Fi or USB (computers, also works from an iPhone)

On the computer: `cd computer`, `pip install -r requirements.txt`, `python server.py`,
then scan the QR code. Without Wi-Fi, use USB tethering or the phone's hotspot.
Allow Python through the firewall on private networks. macOS needs Accessibility
permission for the terminal. Linux needs an X11 session.
For a virtual Xbox controller, also `pip install vgamepad`.

If an iPhone stays on "Connecting", open `https://ADDRESS:8765/cert.crt`, install the
profile and trust it under Settings > General > About > Certificate Trust Settings.
Remove it when done, and never share `computer/data`.

## Project status

Early release. Not yet verified across phones and host devices, so reports are welcome.
Debug APKs from separate builds have different signatures: uninstall the old one before
installing a new one. Sign release builds with your own key before publishing them.

## License

MIT
