# Careflow HMS — Phase 41D Concurrency & Data Integrity Report

**Date:** 2026-12-20  
**Test Database:** Isolated MongoDB 8.2.6 Replica Set `hmsP7` (`127.0.0.1:27018`, `careflow_hms_phase7_test`)

---

## 1. Concurrency & Atomic Protections Verified

1. **Refund Over-Reservation Serialization (`CF-AUDIT-018`):**
   - Two parallel `POST /api/v1/accounts/refunds` requests each requesting `6000` paise against a `10000` paise captured payment were executed concurrently via `Promise.all`.
   - Because `accounts.js` atomically updates `Payment` (`$inc: { __v: 1 }`) inside `session.withTransaction(...)`, WiredTiger serializes the two transactions: **one returned `201`** and the **second returned `400` (`Refund exceeds remaining refundable amount`)**.
2. **Concurrent Open Check-In Prevention (`CF-AUDIT-026`):**
   - `AttendanceRecord` now enforces `{ hospital: 1, employee: 1 }` (`unique: true`, `partialFilterExpression: { checkOutAt: null, checkInAt: { $type: 'date' } }`). Duplicate open check-ins are rejected at the MongoDB index layer with `E11000`.
3. **Section-Scoped Lab Slot Capacity (`CF-AUDIT-022`):**
   - `TestBooking` enforces `{ hospital: 1, assignedLab: 1, preferredDate: 1, slotStart: 1, slotNumber: 1 }` (`unique: true`, `partialFilterExpression: { slotReserved: true }`). Verified 3 bookings succeed up to `labSlotCapacity: 3` and the 4th returns `409`.
4. **Bed Availability & Room Deactivation Sync (`CF-AUDIT-020`):**
   - Deactivating a room syncs `Bed.isActive = false` across all beds in that room and excludes them from `GET /api/v1/dashboard/stats` `availableBeds`.
5. **Render Free-Tier Outbox & Worker Safety:**
   - Outbox items persist in MongoDB (`Notification`) across sleeps/restarts; `idempotencyKey` unique index prevents duplicate sends; OTP expiry is checked before dispatch; provider outages leave clinical/financial transactions intact. Note: exact-minute cron/reminder delivery cannot be guaranteed while a Render Free instance is asleep.

