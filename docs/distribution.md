# Preparing a gateway beta

The ClawHub archive supplies the OpenClaw plugin. The macOS and Linux archives supply the local CLI, gateway, WebAssembly engine, native hook, OpenClaw integration, optional Hermes adapter and pinned YAML runtime. Verify their versions against the release tag. Follow the [Hermes walkthrough](hermes.md) with the extracted files, including removal and a denied read after revocation. This is a maintainer procedure. The [manual install](install.md) and [agent checklist](install-agent.md) describe the available installation routes.

## What testers should know

A Developer ID signature identifies the signer of the native hook. Verify the [detached signature](upgrade.md#verify-a-signed-archive) and release provenance for the entire archive, including the JavaScript, Python and WebAssembly. Apple notarization is an automated check. It cannot certify the behaviour of a skill you add or the actions your agent takes.

Include the version, architecture, source commit, verification steps and [data flows](../README.md#privacy-and-optional-costs) in each release. Keep the MIT license and dependency notices in the archive. Link to [private vulnerability reporting](../SECURITY.md). Review privacy and support obligations again before offering paid services or collecting usage data.

## Prepare the Blood runtime

Use the reviewed native binary for the exact source revision. Generate a relocatable runtime with the matching platform builder in native/comb-gateway/package. Preserve its dependency notices and include the Blood toolchain license, Unicode license and third-party notices. Keep the runtime outside the checkout. Set COMB_BLOOD_RUNTIME to its absolute path. Check architecture, dependencies, minimum OS and provenance before packaging.

The Linux smoke workflow builds the Node gateway only. Never publish its artifact as the Bloody Beta. For a full archive, require bin/comb-gateway and run the following test on the intended platform after extraction.

```sh
python3 -IB scripts/check-blood-switch.py "$PREVIOUS" "$CANDIDATE"
```

## Test a local candidate

Use a clean checkout of the exact reviewed revision on a Mac matching the target architecture. Use Node 26 and the [build prerequisites](install.md#1-get-the-code-and-build).

```sh
npm ci --ignore-scripts
npm test
: "${COMB_BLOOD_RUNTIME:?set the verified runtime directory}"
export COMB_BLOOD_RUNTIME
node scripts/prepare-macos-beta.mjs
```

The script creates a private staging directory under `.scratch` or the directory specified by `COMB_BUILD_DIR`. By default it creates an unsigned local candidate. To sign, set `COMB_SIGN_IDENTITY` to the SHA-1 fingerprint of the chosen Developer ID Application certificate before running the script in a logged-in session. It signs and verifies the native hook, Blood gateway and bundled libraries and builds `notarize.zip` from the same staged files as the tarball. Signing does not submit anything to Apple. Its formula points to a local archive for inspection. Keep it out of the public tap. From the output directory verify the checksum with `shasum -a 256 -c *.sha256`, review the archive inventory, extract it, and exercise `bin/thehivecomb --help` and an audit of a sample vault. Use a disposable Mac for the full install, upgrade, gateway restart and uninstall. Check that the service and hook paths survive a Homebrew upgrade before removing the old version.

## macOS disk image

For beta.8 use a signed, notarized DMG with a stapled ticket. Do not ship the staging tarball. Build the image from the stage directory so it contains the entire thehivecomb folder. Check every file against the inspected stage after mounting the final image read-only. Run the switch test from a quarantined image. Use the final stapled digest in the tap and detached signature.

## Distribution checks

1. Build on a trusted runner from the reviewed commit. Record the commit and architecture. Validate the plugin archive separately. Inspect every executable and include third-party licenses.
2. Before distributing a Mac build, sign the native hook with the publisher's Developer ID Application identity and verify the signature. For a standalone installer, sign the installer with Developer ID Installer. Submit the supported distribution container for [Apple notarization](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution). Verify the accepted result and Gatekeeper behavior on a clean Mac. A local ad hoc signature cannot establish the publisher.
3. Generate checksums from the final signed artifacts. Attach provenance for the **whole archive**, including the JavaScript and WebAssembly. Verify the attestation against the expected repository and build workflow before installation. Signing the native hook alone does not cover the JavaScript.
4. Publish only after authorization. Mark the [GitHub release](https://github.com/TheAngryPit/TheHiveComb/releases) as a pre-release. Use the immutable versioned artifact URL and its final digest in [the tap](https://github.com/TheAngryPit/homebrew-tap). Verify the public download against the signed build. Test the tap on the matching architecture before advertising it. Keep the previous release available for rollback.
5. For ClawHub, attach the exact source commit and `integrations/openclaw` path. Inspect the public scan separately from local plugin validation. Test a fresh installation with hints disabled, a sample load and revocation. Test preloading with the matching gateway before recommending it.

## Verify upgrades before distribution

On each supported platform, extract the trusted beta.7 release and the candidate into separate directories. Run this from the source checkout with the two absolute paths.

```sh
node scripts/check-gateway-upgrade.mjs "$PREVIOUS/bin/thehivecomb" "$CANDIDATE/bin/thehivecomb"
```

The check uses disposable storage, one synthetic skill, one enrollment, the previous bundle’s real vault_load tool in a test adapter and local gateways on ephemeral ports. It runs the previous release, candidate, previous release and candidate in order. Require four consecutive load counts from 1 through 4, a readable history at each transition, unchanged enrollment and vault, and SQLite integrity checks. Record both archive digests. A listening gateway alone can hide a failed history write. Repeat the service restart and plugin checks through the actual installation channel before publication.
