# Third-party notices

The [repository MIT license](LICENSE) covers BoundHarness contributions. Upstream components retain their respective copyrights, licenses and notices.

## Open GSD Core

BoundHarness redistributes the [published @opengsd/gsd-core 1.20.1 npm archive](https://registry.npmjs.org/@opengsd%2Fgsd-core/1.20.1) byte for byte as [`vendor/gsd-core-1.20.1.tgz`](vendor/gsd-core-1.20.1.tgz). The [upstream release](https://github.com/open-gsd/gsd-core/releases/tag/v1.20.1) identifies commit [`9385f4618b52ef68ed8a5e8bdd93cfb25bd87765`](https://github.com/open-gsd/gsd-core/commit/9385f4618b52ef68ed8a5e8bdd93cfb25bd87765). The archive SHA-256 and installation patch fingerprints are recorded in [`vendor/lock.json`](vendor/lock.json).

GSD Core is MIT-licensed, copyright (c) 2026 Open GSD. The original license is present as `package/LICENSE` inside the archive and also reproduced byte for byte in [`vendor/GSD-Core-LICENSE`](vendor/GSD-Core-LICENSE).

[`Install-Core.ps1`](Install-Core.ps1) installs the archive into a candidate workspace. The installer checks the original bytes and installs four replacement GSD modules and one new path helper from [`vendor/k3/`](vendor/k3/). These changes adapt planning inspection, Core tool directory selection, path handling and verification to the governed workspace. The installer also appends the host-managed Git checkpoint instructions to the installed execute-phase workflow. The published archive stays intact. The replacement modules derived from GSD preserve its MIT license and attribution.

## Components inside the GSD archive

The paths below are relative to `package/` in the archive. Upstream documents its bundling procedure in its [vendor README](https://github.com/open-gsd/gsd-core/blob/v1.20.1/gsd-core/bin/lib/vendor/README.md). BoundHarness preserves the embedded bundles and generated notices.

| Component and source | Version | License and copyright | License text |
| --- | --- | --- | --- |
| [js-yaml](https://github.com/nodeca/js-yaml) | 4.3.2 | MIT, copyright (C) 2011-2015 Vitaly Puzrin | [Original npm license](vendor/licenses/js-yaml-4.3.2.txt) |
| [RE2JS](https://github.com/le0pard/re2js) | 2.8.7 | MIT, copyright (c) 2023 Oleksii Vasyliev | [Original npm license](vendor/licenses/re2js-2.8.7.txt) |
| [saxes](https://github.com/lddubeau/saxes) | 6.0.0 | ISC, copyright (c) Contributors. The notice also retains the original sax-js ISC and Mathias Bynens MIT attributions, plus xmlchars 2.2.0 under MIT, copyright Louis-Dominique Dubeau and contributors to xmlchars. | `scripts/lib/vendor-licenses/saxes-6.0.0.txt` and `gsd-core/bin/lib/vendor/saxes.cjs.LICENSE.txt` |
| [tap-parser](https://github.com/tapjs/tapjs/tree/main/src/parser) | 18.3.4 | The upstream package ships MIT text, copyright (c) James Halliday and Isaac Z. Schlueter, and declares BlueOak-1.0.0 in npm metadata. The bundle also includes events-to-array 2.0.3 under ISC, tap-yaml 4.4.2 under BlueOak-1.0.0, and yaml-types 0.4.0 and yaml 2.9.1 under ISC. | `gsd-core/bin/lib/vendor/tap-parser.cjs.LICENSE.txt` preserves the bundled component licenses and attribution. See also the [Blue Oak Model License 1.0.0](https://blueoakcouncil.org/license/1.0.0). |

Codex CLI, Node.js, PowerShell, Git for Windows and optional Python are installed separately by the operator. BoundHarness is an independent project. Product and project names identify the respective integrations.
