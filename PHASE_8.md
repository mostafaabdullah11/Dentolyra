# Phase 8: Practice management

Status: **implementation complete, 2026-12-21. Nothing is committed, pushed or deployed.** No opening balances were imported and no production database was touched. Open decisions are at the end.

Baseline: commit `fa01f14` (Phase 7).

## What the roadmap asks for

`MASTER_ROADMAP.md`, row 8: "Manager role and permissions; invoices, payments, receipts, balances, installments; refunds and adjustments (audited, decimal, transactional); insurance tracking; commissions; staff attendance/payroll; expenses; inventory with batches and expiry; lab orders; sterilization/equipment logs; branches; analytics". Listed blocker: electronic insurance claims need a clearing house (out of scope). `CLAUDE.md`: the Manager has its own rules; nothing is reused from DAWOOD.

## How it works

| Area | What people do | Rules that protect the money |
|---|---|---|
| **Manager role** | Own workspace `/manager`: today's money, what needs attention, appointments today. Created by the clinical lead like any account. | Every business permission, **no clinical access** (patient records, visits, images and clinical prints are refused by the server). |
| **Permissions** | 19 permissions (see bills, make invoices, take payments, change prices, give money back, correct invoices, claims, expenses, pay, stock, lab, sterilisation, reports, settings). Doctors and reception get sensible defaults; the manager ticks or unticks per person. | Read from the database on every request, so a change applies at once. Nobody changes their own; only the manager gives access to pay or settings. |
| **Invoices** | Signed visits appear as "Finished work to bill" at today's list price. Reception ticks the work, saves a draft, issues it. | Without "change prices" only the list price is allowed. Issued invoices never change. Gapless numbers per kind (INV, RCP, REF, CRN, CLM, EXP, LAB, STE). |
| **Payments and receipts** | Cash, card, transfer or wallet, with a reference. A payment without an invoice is kept as credit. Receipt printed (A5, Arabic labels) with a verification code. | Never more than is owed. A repeated click with the same request id records one payment; the same id with different details is refused. |
| **Balances** | Patient owes / insurer owes / credit on the account; money history with every line. | One append-only, balanced ledger. Balances are always calculated from it, never stored or typed in. |
| **Installments** | Payment plan of 2–24 monthly amounts that must add up to what is owed; late and due-this-week list. | Plan states are derived from payments; ending a plan needs a reason. |
| **Refunds and corrections** | Give back part of a payment or of the credit; credit note (charge less); cancel an invoice. All with a reason. | Never more than was paid; new ledger lines, never edits. Cancel is refused once the insurer has paid; it frees the work for a new invoice, cancels the claim and ends the plan. |
| **Insurance** | Companies, patient policies (cover %, yearly limit, validity). The invoice splits each line; a claim is made on issue; sent, answered, insurer payment, shortfall to the patient or written off by the clinic. Late claims by the company's payment days. | Insurer share is recalculated on issue: if it changed since the draft, the issue stops and says so. |
| **Commissions and payroll** | Salary terms per person (doctors: % commission on money received for their invoice lines). One payroll per month: calculate, adjust a slip, approve, mark paid; private payslips. | Approve only after the month ends and after a recalculation; negative net refused; approved payroll frozen by a database trigger. |
| **Attendance** | Clock in and out on the account page; a forgotten clock-out is corrected with the real time. Leave requests. Managers correct entries. | Corrections are audited; hours are informational (not used for pay). |
| **Expenses** | Category, amount, paid on, paid to, method, branch. | Cancelled with a reason, never deleted. |
| **Stock** | Items, suppliers, batches with lot and expiry, use, receive, count, discard, return, transfer between branches, find a lot. | First-expiry-first-out; expired stock refused; traceable items (implants) need a patient and lot. |
| **Lab orders** | Order, sent, received, fitted, returned or cancelled; printed lab slip (file code only). | Changes only while ordered. |
| **Sterilisation and equipment** | Record cycles; spore test passed or failed; equipment log and out-of-service. | A failed spore test puts the steriliser out of service and lists every load since the last pass. |
| **Branches** | Each person, booking, invoice and batch has a branch; branch filter in reports. | A branch with staff, coming bookings or stock cannot be closed. Moving a doctor moves bookings from tomorrow. |
| **Analytics** | Reports: money per month (bar chart with table view), received by method, expenses, per doctor, most billed work, who owes (aging), operations (busy-hours heatmap, no-shows, waiting time, doctors' time, labs, sterilisation). CSV export. | Cash basis, max 366 days, CSV guarded against formula injection; exports are logged. |

Also: the patient portal has a read-only **Bills** page; the treatment-plan comparison shows an **estimated fee, insurance share and patient share**; the reception departure list has a **Bill** link.

## Safety and access

- Money is `numeric(12,2)` in EGP, rounded half away from zero; the web parses amounts in piastres (no floating point).
- Every money action runs in a transaction with a lock on the patient's account; concurrent edits are refused with a "reload" message (row versions).
- Every change is in the activity log (who, when, before and after). Clinical audit stays separate.
- The manager never sees patient records; lab slips and payslips carry no verification code; payslips are visible to the person and to pay managers only.

## Decisions and reasons

- **One ledger, no stored balances:** corrections are always visible and balances cannot drift.
- **Billing starts on a set date** (`BillingFrom`): old signed visits do not suddenly appear as unpaid work.
- **Commission on money received, not on invoices:** a doctor is not paid for work the patient never paid.
- **No VAT:** dental care is assumed exempt; the invoice says "No VAT is charged".

## Bugs found and fixed on the way

- A payment or refund dialog cleared its receipt when the page reloaded after saving.
- A non-manager could reset their own permissions to the role defaults; the server now compares the sets.
- **Older race (Phase 6):** a new visit took two clock readings, so on a busy machine an untouched visit could count as "started" and could not go back to the waiting room. One reading now.
- **Older bug (Phase 5e):** "Ask this record" listed a visit's finished work in whatever order the database returned it. With the Phase 8 schema that order changed (most likely through the new indexes) and E2E 24 caught it; the work is now listed in the order it was entered.
- Screenshot review: the invoice editor cut off names, prices and doctors; money tables scrolled sideways (invoice numbers on three lines, an empty actions column); money on stat cards broke over two lines on phones; "Give back" was offered on a cancelled invoice although the server refuses it there. All fixed.

## Test results (2026-12-21)

| Suite | Result |
|---|---|
| Backend (`dotnet test`, real PostgreSQL) | 753 passed, 0 failed, 4 skipped (52 new) |
| Web (`vitest`), typecheck, production build | 397 passed, 0 failed, 31 files (35 new); typecheck and production build clean |
| Browser end to end (Playwright on Edge, real API and database) | 68 tests (4 new, spec 28). Final run, two stacks side by side: 67 passed, 1 failed (see below) |
| Migration on a temporary copy of the local development database | upgrade, rollback and second upgrade work; existing data kept |

The 4 skipped backend tests are the opt-in evaluations of the real local AI models, skipped before this phase too.

**The one browser failure.** `01-golden-path` ran out of its 90-second limit on its last step (the patient's sign-in code) while the local-AI specs were running on the other stack. Run alone it passed twice (36 s and 25 s). The limit was not raised. An earlier full run also had 23 (voice) and 01 slow under the same load; both passed alone.

**The known intermittent imaging test** (`19-imaging`, an X-ray must be drawn in under 500 ms) passed in both full runs of this phase. Nothing was changed for it.

## Limits

- **No electronic insurance claims** (roadmap blocker): claims are tracked by hand.
- **EGP only, no VAT, no tax reports.**
- **Leave does not block the calendar**; attendance hours do not change pay.
- **Lab costs and stock purchases are not turned into expenses automatically.**
- **Menus update at the next sign-in** after a permission change (the server applies it at once).
- **The manager can read lab-order instructions** (they are operational, not the record).
- **Rolling the migration back is refused** once any financial data exists.
- **The local development database is not upgraded yet**; the migration runs the next time the demo starts. No opening balances exist.

## Owner decisions

1. A local commit of Phase 8.
2. The date billing starts (`BillingFrom`) and the real price list, salaries and commission rates (all demo values today).
3. Whether VAT or any other tax applies to the clinic.
4. Whether leave should block bookings, and whether hours should affect pay.
