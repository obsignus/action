# Changelog

## 1.0.0 (2026-12-20)

First version of the official GitHub Action of the Obsignus API.

- The `timestamp` operation gives the files of a workflow a qualified electronic time stamp. By default, it computes the SHA-256 hash of each file on the runner and sends only the hash and the file name; with `timestamped-pdf`, it sends PDFs of up to 25 MB, which come back with the time stamp inside them. Each proof bundle is named after its file and written next to it, or in `output-dir`, never over an existing file.
- The `verify` operation checks proof bundles as they are, without unzipping them, with the files they time-stamp; it also checks time-stamped PDFs, `.asics` envelopes and `.tsr` proofs. Only the time-stamp token and the hash of each file are sent, except for a time-stamped PDF, which carries its time stamp inside it.
- The `quota` operation reads the balance of the API key.
