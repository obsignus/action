# Changelog

## 1.0.1 (2026-12-25)

- The `verify` operation checks a proof bundle that also holds the file it time-stamps, next to its proof (`devis.pdf` and `devis.pdf.tsr`), such as the examples of the Obsignus website or a folder zipped again with the file. It said that such an archive was not a proof bundle. The hash of the file is computed on the runner, and the file is not sent; `checked.document` says that the file is the one in the bundle. The file of the same name next to the bundle, or in `documents-dir`, goes first.
- An archive too large to be a proof bundle gets a message that says how to check a bundle kept with a large file.
- File names with accents are read correctly in an archive that does not declare them as UTF-8, such as one made by the Finder of macOS.

## 1.0.0 (2026-12-20)

First version of the official GitHub Action of the Obsignus API.

- The `timestamp` operation gives the files of a workflow a qualified electronic time stamp. By default, it computes the SHA-256 hash of each file on the runner and sends only the hash and the file name; with `timestamped-pdf`, it sends PDFs of up to 25 MB, which come back with the time stamp inside them. Each proof bundle is named after its file and written next to it, or in `output-dir`, never over an existing file.
- The `verify` operation checks proof bundles as they are, without unzipping them, with the files they time-stamp; it also checks time-stamped PDFs, `.asics` envelopes and `.tsr` proofs. Only the time-stamp token and the hash of each file are sent, except for a time-stamped PDF, which carries its time stamp inside it.
- The `quota` operation reads the balance of the API key.
