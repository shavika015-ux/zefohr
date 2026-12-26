---
name: Attendance mark rules
description: User-approved thresholds and classification behavior for processed attendance.
---

The user's initial attendance setup is Monday–Friday in Asia/Kolkata, with a 09:00–18:00 general shift, 60-minute break, and 10-minute late grace. A day below 3 worked hours is absent; 3 to under 8 hours is half-day; 8 or more is full-day. Count late arrivals and early exits separately over the configured 30-day period. The event that reaches the configured threshold (3) makes that event's day a half-day; later events do not keep triggering penalties while the count remains over the threshold. A missing in/out punch is absent when that handling option is selected.

**Why:** On 2026-12-01, the user confirmed these values and selected “Half-day on late days,” meaning the threshold-reaching day is the half-day.

**How to apply:** Keep these rules editable per workspace. Apply mark counts when attendance is processed, preserve the mark counts and trigger in the calculation snapshot, and let the monthly close consume payable/LOP totals. Do not calculate salary deductions in the attendance module.
