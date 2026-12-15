# Contributing

Open an issue before large changes. For bugs, include your device models, operating system
versions and the steps to reproduce.

- `app/src/main/assets`: the interface and pairing for phones.
- `app/src/main/java`: Android Bluetooth and accessibility code.
- `computer`: the desktop app. Try it with `python computer/server.py --dry-run`.
- `relay`: the pairing server for Cloudflare Workers. `wrangler.toml` deploys it.

For local work, run `node relay/local.mjs`, then pass `--relay http://localhost:8080` to the
desktop app. Before a pull request run `python -m unittest discover computer` and
`gradle testMobileDebugUnitTest assembleMobileDebug assembleTvDebug`.
