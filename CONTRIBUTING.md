# Contributing

Open an issue before large changes. For bugs, include your phone model, Android
version, the device you controlled and the steps to reproduce.

- `app/src/main/java`: Bluetooth (HID) code.
- `app/src/main/assets/controller.html`: the whole interface, shared by the app and server.
- `computer/server.py`: the optional Wi-Fi and USB server. Try it with `--dry-run`.

Run `gradle testDebugUnitTest assembleDebug` before a pull request.
