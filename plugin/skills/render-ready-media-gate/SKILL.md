---
name: render-ready-media-gate
description: Use when preparing, publishing, diagnosing, or reconciling creator video and caption deliveries across TikTok, Instagram Reels, and YouTube.
---

# Render Ready Media Gate

Use the MCP tools to inspect MP4 container structure, audit SRT/VTT timing, classify caller-provided upload status traces, compare approved and received file manifests, and build a report with a LoaF receipt. For larger local files, prefer the browser studio so media bytes stay on the user's device.

Explain that container checks do not decode playback or guarantee platform acceptance. Treat upload statuses and manifests as caller-supplied; this server does not call platform APIs. Never call an upload published based only on a transfer or processing status. Reconcile the current platform object before retrying an uncertain upload.
