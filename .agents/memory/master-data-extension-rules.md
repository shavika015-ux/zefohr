---
name: Master-data extension boundaries
description: User constraints for additive HRMS master-data work and its approval boundaries.
---

Extend the HRMS additively; do not rebuild or restructure working screens. Never drop or rename existing tables, columns or routes. New columns must be nullable or have defaults, through migrations.

**Why:** The user requires existing screens and data to remain intact.

**How to apply:** Reuse current components, naming, folders and styling. Any new generic master-page or CRUD abstraction is for new screens only unless the user explicitly approves migrating old screens.

Login, Subscription, Payment history and payroll run approval/locking logic remain protected unless separately approved. The user approved encrypted employee CTC, salary-structure calculation, working-day proration from locked attendance, and per-run HRMS records for advance recovery and other deductions. Eligible employees start included in batch payroll, with explicit exclusions.

**Why:** The user chose working days in the month as the proration basis and HRMS as the source for advances/deductions, while preserving the existing independent review and lock flow.

**How to apply:** Keep CTC, adjustments and payroll values encrypted; calculate only configured salary-structure lines, prorate them by payable scheduled workdays from locked attendance, and apply recorded adjustments per payroll run. Preserve maker-checker approval and locking; do not infer statutory rules or execute payments. Configurable leave/correction workflows must not change current behaviour until separately confirmed.

Recruitment, Performance and Learning optional modules require an explicit “go” for each.

**Why:** The user made each optional module separately opt-in.

**How to apply:** Record coverage gaps but do not build these modules merely because they appear in the target catalogue.

Master seeds must be idempotent by code per company, must preserve existing data and must never delete or overwrite user-edited records.

**Why:** The user specified preservation even when topping up incomplete catalogues.

**How to apply:** Check existing names as well as codes to avoid duplicates, and keep seeds separate from assumptions about statutory rates or company-specific financial entitlements.

The pay-component master uses the 12 earnings and visible classifications from the supplied reference. Keep amounts and proration unset; do not invent names or rules for categories not shown.

**Why:** The user replaced the earlier nine-component blank-rule starter request with the visible 12-row reference.

**How to apply:** Seed the visible earnings and classifications idempotently, fill only blank fields on matching seed-owned records, and leave unseen categories for user-provided entries.

PF and ESI setup steps use the currently effective tenant statutory-contribution master rule for employee and employer rates; do not seed sample rates or maintain a second setup-step rate.

**Why:** The user asked that the employee contribution rate come from the master.

**How to apply:** Direct rate changes to the statutory-contribution master. The user later asked for setup-step dropdowns for PF employee rate, ESI employee share and ESI ceiling: default to the master value, save any override as a setup preference only, and keep other master values read-only. The fixed choice lists are temporary.

The Tax Details responsible person's PAN must remain editable, but it must be stored separately from ordinary setup preferences and encrypted with tenant-bound AES-GCM; only saved status may be returned to the browser.

**Why:** The user approved editable PAN entry with encrypted persistence, not plaintext storage or readback.

**How to apply:** Validate PAN format, store only ciphertext and encryption metadata, and keep the field write-only with an “on file” hint.

Standard employee document types start optional, with no expiry requirement, and apply to all employee types unless explicitly configured.

**Why:** Document names alone do not establish an organisation's retention, compliance, or onboarding policy.

**How to apply:** Seed only neutral upload limits and supported formats by default. Do not make a type mandatory or block an HR workflow unless the organisation has confirmed that behavior.

The user wants HRMS application setup handled step by step, with each setup stage checked before moving on.

**Why:** The user explicitly said they are proceeding step by step through this application's setup.

**How to apply:** Report what is complete, what remains pending, and the immediate next setup step without jumping ahead.

Trial fixtures must be added only to an explicitly marked active demo company in the shared demo tenant. Preserve existing employees and unassigned master records, keep company-linked references within that company, and leave payroll, budget, and benefit values unset.

**Why:** Shared trial data includes records that are not demo fixtures, and test records must never be mistaken for real payroll or statutory data.

**How to apply:** Confirm the demo tenant and company before writing; use tenant-scoped runtime access, add audit events in the same transaction, and do not attach existing employees unless the task specifically requires it.
