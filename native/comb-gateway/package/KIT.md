# TheHiveComb · private Blood gateway rehearsal

Use this kit only for the synthetic test. It contains the signed beta.7 baseline and a private Blood gateway. Only the baseline has a public release signature. The outer archive and the Blood build have no release signature or Apple notarization. Compare the SHA-256 of the outer archive with the separate trusted receipt before extracting it.

## Run the rehearsal

Use a non-root account with Python 3.11 or newer, Node 26.15.1 or a later 26.x patch and OpenSSH with `ssh-keygen -Y verify`. The macOS build targets Apple silicon and macOS 27.3.1 or newer. The Linux build targets x86-64 with glibc 2.36 or newer. Extract this kit into an empty directory and run the following command inside `Comb-lab`.

```sh
python3 -IB rehearse.py
```

The script takes no arguments. It does not need your gateway, your vault, an OpenClaw login, a provider key or a network connection. Never give the executable access to an existing installation. The rehearsal uses the beta CLI for enrollment and the Blood binary for the candidate gateway. The bundled OpenClaw plugin remains the beta.7 plugin.

## What success looks like

A successful run prints one JSON receipt with `status` set to `pass`, `counts` equal to `[1,2,3]` and `cleaned` set to `true`. The same port and SQLite database serve three real reads across the upgrade and rollback. The last read uses the edited skill. The script also checks the changed pre-roll setting, both sides of a revocation, the registry token, database integrity and the two complete runtime trees.

One test deliberately fails a candidate after it has answered an authenticated ping. Recovery must start and authenticate the previous gateway. Another keeps the port busy. Recovery must report that the previous target is selected and unavailable, then restart it once the port is free. Cooperating writers share a lock. The script refuses a stale switch request.

## Cleanup

The test owns a temporary directory and loopback processes. It stops them and removes its temporary data on normal exit and handled errors. The directory you extracted remains. No system service, package manager, login item or host registration is changed. If verification fails, keep the error and the outer archive hash. Do not disable verification or change a production profile.
