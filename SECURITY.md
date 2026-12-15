# Security

## How pairing works

The controlled device shows a random 6-letter code, which only finds it on the pairing
server. The two devices then exchange keys (ECDH P-256, with the controller committing to
its key first) and encrypt with AES-GCM. The person compares a 4-digit number before
allowing, which exposes anyone sitting in the middle.

The pairing server runs on Cloudflare Workers (`relay/worker.js`). It sees network addresses, connection times and message sizes. It does not
store messages. The iPhone web page is served by that server, so iPhone users must trust it.

## Reporting a problem

Please use GitHub's private vulnerability reporting (Security tab) instead of a public issue.
