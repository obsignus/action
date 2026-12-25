# Obsignus for GitHub Actions

Official GitHub Action of the [Obsignus API](https://obsignus.com/api/). Your workflows give their files, such as those of a release, a qualified electronic time stamp, from a qualified trust service provider under the EU eIDAS regulation, and verify time stamps. By default only the SHA-256 hash of each file is sent: the document does not have to leave the runner.

A time stamp proves that a file existed, exactly as it is, at a given date and time. It is not a signature: it does not say who wrote or approved the file.

[Setup](#setup) · [Usage](#usage) · [Inputs](#inputs) · [Outputs](#outputs) · [How it behaves](#how-it-behaves) · [Development](#development)

## Setup

1. Create an account on [obsignus.com](https://obsignus.com/api/): an email address is all it takes, with no password and no card.
2. Create an API key in your [dashboard](https://obsignus.com/dashboard/), in the **API** tab (**API keys** once you have one). A test key, which starts with `obs_test_`, is free: it makes up to 50 test time stamps a day, which have no value as proof. A live key, which starts with `obs_live_`, makes qualified time stamps, taken from the packs of your account. Obsignus shows a key only once, when it is created.
3. Store the key as a secret of your repository, `OBSIGNUS_API_KEY` for example: **Settings**, **Secrets and variables**, **Actions**, **New repository secret**.

## Usage

### Time-stamp the files of a release

This workflow builds the files of a release, gives each one a time stamp, and publishes them with their proof bundles:

```yaml
name: Release

on:
  push:
    tags: ['*']

permissions:
  contents: write

jobs:
  release:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7

      # Your build writes the files of the release into dist/.
      - run: make dist

      - name: Time-stamp the files of the release
        uses: obsignus/action@v1
        with:
          api-key: ${{ secrets.OBSIGNUS_API_KEY }}
          files: dist/*

      - name: Publish the release, each file with its proof bundle
        run: gh release create "$GITHUB_REF_NAME" dist/* --verify-tag
        env:
          GH_TOKEN: ${{ github.token }}
```

Each file of `dist/` gets its proof bundle next to it, under its own name followed by `.obsignus.zip`: `dist/app.tar.gz.obsignus.zip` for `dist/app.tar.gz`.

### Keep the proof bundles as an artifact

```yaml
      - name: Time-stamp the reports
        uses: obsignus/action@v1
        with:
          api-key: ${{ secrets.OBSIGNUS_API_KEY }}
          files: reports/**/*.pdf
          output-dir: proofs

      - uses: actions/upload-artifact@v7
        with:
          name: proofs
          path: proofs/
```

GitHub deletes the artifacts of a workflow after 90 days by default. Keep the proof bundles for as long as the files may need proving: with the files of a release, in the repository, or in your own storage.

### Time-stamped PDFs

```yaml
      - uses: obsignus/action@v1
        with:
          api-key: ${{ secrets.OBSIGNUS_API_KEY }}
          files: contracts/*.pdf
          timestamped-pdf: true
```

Each PDF, of up to 25 MB, is sent to Obsignus, which reads it in memory and does not keep it. Its proof bundle holds the PDF with the time stamp inside it, `contract-timestamped.pdf` for `contract.pdf`. A PDF that Obsignus cannot time-stamp inside, a damaged one for example, comes back in an `.asics` envelope that keeps it unchanged, with its time-stamp token, and the run warns of it.

### Verify proof bundles

```yaml
      - name: Check that the files are the ones time-stamped
        uses: obsignus/action@v1
        with:
          api-key: ${{ secrets.OBSIGNUS_API_KEY }}
          operation: verify
          files: dist/*.obsignus.zip
```

Each proof bundle is checked as it is, without unzipping it, with the file it time-stamps: the action looks for that file by its name next to the bundle, or in `documents-dir`, then in the bundle itself, when the file was kept there next to its proof. Only the time-stamp token and the hash of the file are sent. The step fails when a file is not intact, or when a proof cannot be checked. The `verify` operation also checks time-stamped PDFs, `.asics` envelopes and `.tsr` proofs, and bundles made outside this action, whatever their name.

### Read the balance

```yaml
      - name: Read the balance of the API key
        id: balance
        uses: obsignus/action@v1
        with:
          api-key: ${{ secrets.OBSIGNUS_API_KEY }}
          operation: quota

      - if: fromJSON(steps.balance.outputs.remaining) < 20
        run: echo "::warning::${{ steps.balance.outputs.remaining }} time stamps left on the Obsignus API key"
```

## Inputs

| Input | Default | What it does |
|---|---|---|
| `api-key` | required | Your Obsignus API key, from a secret of the repository |
| `operation` | `timestamp` | `timestamp` time-stamps the files, `verify` checks proof bundles, `quota` reads the balance of the key |
| `files` | | The files to time-stamp, or the proofs to verify: one path or glob pattern per line, relative to the workspace |
| `timestamped-pdf` | `false` | Send each file, a PDF of up to 25 MB, so that it comes back with the time stamp inside it |
| `language` | language of the account | Language of `attestation.txt` in each proof bundle, `en` or `fr` |
| `output-dir` | next to each file | Folder where the proof bundles are written, created when needed |
| `documents-dir` | next to each proof | For `verify`, the folder of the files the proofs time-stamp |
| `max-files` | `100` | The most files one run may time-stamp: when more files match, nothing is sent |

## Outputs

| Output | Operation | Content |
|---|---|---|
| `bundles` | `timestamp` | The proof bundles written, one path per line |
| `results` | all | JSON: one entry per file for `timestamp`, the report of each proof for `verify`, the balance as the API returns it for `quota` |
| `verdict` | `verify` | `intact` when every proof is intact, otherwise the worst verdict found: `modified`, `unsigned` or `invalid` |
| `remaining` | `quota` | The time stamps the key may still make; for a test key, those of today |

An entry of `results` for `timestamp`:

```json
{
  "file": "dist/app.tar.gz",
  "sha256": "36c0723a0cb63cc46375baf0e370d1af6c1540dd9d2cf539c4f6db080e75d333",
  "sent": "hash",
  "bundle": "dist/app.tar.gz.obsignus.zip",
  "timestamp_id": "ts_62434c50d43113c92fd3",
  "time": "2026-12-20T16:35:08Z",
  "level": "RFC3161",
  "format": "tsr",
  "test": false
}
```

`level` is `RFC3161` for a hash, `PAdES-DTS-LT` for a time-stamped PDF (`PAdES-DTS` with a test key) and `ASiC-S-TST` for an `.asics` envelope. For `verify`, each entry is the report of the API, with `verdict`, the `timestamps` found with their date and time, whether each one is qualified, and `checked`, which says what the action read and sent. The full reference is in the [API documentation](https://obsignus.com/docs/).

## How it behaves

- **Only the hash leaves the runner, by default.** The action computes the SHA-256 hash of each file on the runner and sends the hash and the file name. A file of any type and size is time-stamped this way, and the file itself never travels. It is sent only with `timestamped-pdf`, for PDFs that should carry their time stamp inside them.
- **The proof bundle.** Each file gets a ZIP file named after it, written next to it or in `output-dir`. For `app.tar.gz`, it holds `app.tar.gz.tsr`, the time-stamp token of the hash, with `timestamp.tsr`, `certificates.pem`, `SHA256SUMS`, `attestation.txt` and `journal.json`. Keep the bundle with the file: together, they prove that the file existed at that date and time. The file itself is left unchanged.
- **Everything is checked before the first time stamp.** The step stops, and sends nothing, when no file matches, when a proof bundle would overwrite a file, when two bundles would have the same name in `output-dir`, when more files match than `max-files` allows, or, with `timestamped-pdf`, when a file is not a PDF of up to 25 MB, or is protected with a password.
- **Patterns.** `*` and `?` match within a name, `**` across folders, `{a,b}` either name. A path to a folder takes every file in it and in its subfolders. A line that starts with `!` leaves files out. A name that starts with a dot is matched only by a pattern that starts with a dot too, such as `.*` or `.env`. Empty files are left out with a warning, and so are proof bundles, which are never time-stamped themselves.
- **Quota.** Each file time-stamped uses one time stamp from the balance of your API key. A refused request and a failure on the side of Obsignus count for nothing. The `verify` and `quota` operations are free.
- **Test keys.** A test key makes free test time stamps, up to 50 a day. The run says so in a warning and in its summary: they have no value as proof.
- **Errors.** The files are time-stamped one after the other. A refusal stops the step: the proof bundles already received are written and listed, and the files not time-stamped are named. A request is sent again only when the API asks to slow down: the action waits for the delay it gives, 30 seconds at most, and tries again, twice at most. Running the workflow again time-stamps every file again.
- **The summary.** The page of the run shows each file with the date and time of its time stamp and its proof bundle, or, for `verify`, the verdict of each proof.
- **The key.** It is masked in the log, and sent only to Obsignus, in the `Authorization` header of each request.

Every request carries `User-Agent: obsignus-action/<version>`. Mention it when you contact support: it tells your requests apart in the logs of the API.

`obsignus/action@v1`, as above, follows the latest version 1.x.x. To pin one version, write `obsignus/action@v1.0.1`, or the full SHA of its commit with the version in a comment, `obsignus/action@<SHA> # v1.0.1`: GitHub recommends the SHA as the safest choice.

## Development

The action has no dependency: the runner starts `src/index.js` with its Node.js 24 runtime, on Linux, Windows or macOS.

```bash
npm test
```

runs the tests against a fake Obsignus API on a local port: no key and no network are needed. The **CI** workflow runs them on Linux and Windows, when started by hand.

### Releasing

1. Set the version in `package.json` and in the pinning example of this README, and date its section in `CHANGELOG.md`.
2. Run `npm test`.
3. Commit, then push an annotated tag named `v` and the version, by its ref: `git push origin refs/tags/v1.2.3`. The **Release** workflow runs the tests, creates the GitHub release of the tag from its section of `CHANGELOG.md`, and moves the tag of the major version, `v1`, to it.
4. Check that the [Marketplace page](https://github.com/marketplace/actions/obsignus) lists the version: GitHub adds the releases of a listed action by itself.

## Resources

- [Obsignus API documentation](https://obsignus.com/docs/)
- [Verify a time stamp in the browser](https://obsignus.com/verify/)
- [Obsignus privacy policy](https://obsignus.com/privacy/)
- [Obsignus terms of sale](https://obsignus.com/terms/)

## Support

Open an [issue](https://github.com/obsignus/action/issues) or write to contact@obsignus.com.

## Licence

MIT, see [LICENSE](LICENSE).
