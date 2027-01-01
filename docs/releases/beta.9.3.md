# TheHiveComb 0.1.0-beta.9.3 · release candidate

## One vault per Pi Roam session

Two teams can use different versions of the same procedure. The [optional Pi Roam 1.12 plugin](../../integrations/pi/roam/README.md) uses the session's own gateway registration for automatic pre-roll, search and load. It is off by default. Existing shared connections remain shared until you deliberately switch.

Choose a trusted vault for each main conversation and reopen the session to register its tools. With Jev enabled the current request and candidate descriptions can go to the provider. Keep restricted sessions away from unrestricted shell access and shared MCP connectors. Revocation stops future access. Start a fresh conversation to exclude previous answers from context.

## First use

Blood keeps existing filesystem subscriptions when another vault joins. New subscriptions start after the reply. Explicit library listings recheck the catalog on demand after 200 ms when filesystem events lag. There is no background polling of idle vaults. Slow inference can still exceed the five-second plugin deadline.

## Roll back

Revoke the new grants using the candidate CLI before reverting. Disable the native plugin and follow the [shared connector instructions](../../integrations/pi/README.md) only if all sessions may use the same vault. Keep your vault and usage database when restoring the previous gateway.
