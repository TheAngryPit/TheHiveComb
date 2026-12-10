---
name: debug-container-crash
description: "Find why a container keeps crashing or restarting under Docker or Kubernetes: exit codes, OOM kills, failing probes, missing configuration or a wrong entrypoint. Use when a pod is in CrashLoopBackOff, a container exits right after it starts, or it restarts under load. Not for writing or slimming the image itself."
license: MIT
---

# Debug container crash

## Steps

1. Read the exit code and last state: 137 is an OOM kill, 127 a missing binary, 1 an application error.
2. Read the previous container's logs and the cluster events for the pod.
3. Check probes, resource limits, environment variables and mounted secrets against what the app expects.
4. Reproduce locally with the same image, environment and memory limit.
5. Fix the cause and watch the restart count stay at zero under real load.

## Watch for

- A liveness probe that is too strict kills a healthy but slow-starting app.
- Raising the memory limit without finding what grew only delays the next crash.
