---
name: Company setup location flow
description: Keep work-location identity and geography in the master and statutory registration choices in company setup.
---

Work Locations is the source for location identity and geography. Company setup's Locations step lists saved locations and manages minimum-wage zone, holiday calendar, address, and statutory registration values; it should not duplicate State, City, or Time zone controls. Adding a location from setup opens the Work Locations creation flow and returns the saved location to setup.

**Why:** The user wants location geography managed through one master, with local payroll and compliance settings handled in company setup.

**How to apply:** Keep the setup step's `+ Location` action connected to the master create flow, preserve master-backed Country/State/City choices there, and return to the selected setup location after saving.
