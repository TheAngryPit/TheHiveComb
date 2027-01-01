# TheHiveComb 0.1.0-beta.9.2 · release candidate

## Keep your existing vault

An owner installation can start Blood with an existing registered skills directory under the same account's home. No move, duplicate installation or new registration is required. Private provider keys may stay one directory above the gateway. [Check the layout and preview engine selection](../blood.md#check-an-existing-installation) before restarting. The startup event tells you which engine actually started.

Node remains available for rollback and for profiles that Blood cannot serve. Keep the existing registration and vault. Stop the candidate when idle and restore the previous launch command with its original gateway directory. Verify access with an allowed skill and confirm a revoked registration stays denied. Do not restore an older usage database over subsequent activity.

## Pi preview

[Pi CLI](../../integrations/pi/README.md) can request an optional pre-roll from the loopback gateway. Existing MCP users can add or remove that extension independently of their registration. Review the data sent to the configured provider before enabling it. Pi Roam starts a local MCP adapter over stdio. Its machine configuration rejects HTTP authorization headers. If you already ran the preview installer, [upgrade that connection](../../integrations/pi/README.md#upgrade-a-pi-roam-connection) to keep the same vault and registration. Roam can search and load skills on request. Automatic pre-roll remains off in Roam.

## Verification scope

The paired gateway checks compare Node and Blood for discovery, reads, permissions, revocation and pre-roll. They use a local provider fixture. Real provider checks and model conversations are separate. A gateway response alone does not establish that a client used a procedure.
