---
name: Employee document storage
description: Storage provider and migration constraints for private platform HRMS employee files.
---

Platform API employee documents use ImageKit as the only storage provider. Do not add a fallback to Replit Object Storage. Keep uploads private and expose files only through authorized API reads.

**Why:** The user is deploying the existing solution outside Replit and explicitly chose ImageKit for employee document storage.

**How to apply:** Require ImageKit server credentials for employee file operations. Existing database records with legacy object-storage references must be copied to ImageKit and mapped before they can be opened or deleted.
