# Private Linux fixture bundle

Build only on the existing Debian 12 amd64 Blood validation image, with a trusted, independently verified gateway binary and an existing empty output directory:

```sh
python3 package/linux/build.py /path/to/verified/comb-gateway /path/to/empty-directory
/path/to/empty-directory/bin/comb-gateway v2 gateway serve ...
```

The builder invokes `ldd` on its input, so never use it on an untrusted binary. It resolves dependencies from the build host, copies them as regular files, and includes the repository LICENSE, Debian copyright notices and the license for the llhttp 9.5.0 library built by the validation image. The builder requires Python 3, readelf, ldd, dpkg-query, and the Debian package copyright files. It does not verify the provenance or digest of the binary or host libraries. Verify those separately before building. The llhttp notice is valid only for the known validation image's llhttp build.

The launcher requires Linux x86-64, `/bin/sh`, `/usr/bin/dirname`, and the host glibc family and loader at `/lib64/ld-linux-x86-64.so.2`. The supplied binary requires glibc 2.34 or later, and the copied Debian 12 libraries require glibc 2.36 or later. It checks that every recorded library exists and rejects loader resolutions outside the bundle except the glibc family. No PATH entries are required. The launcher must be invoked by its bundle path, not copied away from the bundle. Other runtime services such as DNS and TLS trust stores may depend on host configuration; they are outside this loopback-only fixture proof.

This is a private fixture-only artifact. Use synthetic data, the private lab marker and a loopback provider. Do not use personal data or point this gateway at an existing installation. Package notices are included for review, but this experiment has not established all requirements for redistribution of every dependency and is not a public release.

## Ubuntu runtime evidence

The separate `build-ubuntu.py` builder records each resolved shared library's SHA-256, Debian binary package and version, and source package and version in `notices/dependency-provenance.json`. It includes the system's full GPL-2, GPL-3, LGPL-2.1 and LGPL-3 texts as well as each package copyright notice. It stops if package provenance or one of those texts is unavailable.

This manifest is an inventory from the build host. It does not verify the host libraries against Ubuntu's published packages and does not itself provide corresponding source. The statically built llhttp is explicitly marked `source-version-unverified` until the build records and checks its exact source package. Before distribution, verify every bundled binary against its recorded package, retain its exact corresponding source and associated source-version metadata, identify applicable terms and exceptions for each distributed component, and supply the required source and licence materials through a valid distribution route. Verify third-party Rust and Blood notices independently for the actual build. Do not treat the inventory as licence clearance.
