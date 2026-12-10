---
name: write-dockerfile
description: "Write a small, secure, fast-building Dockerfile for an application: multi-stage build, pinned base image, non-root user, layer caching. Use when an app needs to be containerized or its image is huge or slow to build."
license: MIT
---

# Write dockerfile

## Steps

1. Choose a pinned base image of the smallest suitable kind.
2. Copy dependency manifests first and install, then copy the source, so the install layer caches.
3. Build in one stage and copy only the output into a slim runtime stage.
4. Run as a non-root user and expose only the needed port.
5. Add a dockerignore, build the image, and run it once with the real start command.

## Watch for

- Never bake secrets into an image layer.
- latest is not a version.
