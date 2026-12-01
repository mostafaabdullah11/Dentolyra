# 03 — Permissions and Security

**Only 3 user-facing roles:** Doctor, Reception, Patient. Staff-account provisioning is a **specific permission on a designated primary Doctor**, not a fourth user-facing role.

| Data / Action | Doctor | Reception | Patient |
|---|---|---|---|
| Public site, doctor directory, public availability | Yes | Yes | Yes |
| Register patient and edit administrative contact fields | Limited as clinically needed | Yes | Own editable preferences only |
| See phone/email of every patient | No by default | Yes, for assigned clinic operations | Own verified profile |
| Book/reschedule/cancel | Own authorized schedule assistance | Yes | Own booking, policy-limited |
| Check in / send to doctor | View own queue | Yes | No |
| Review medical history/allergies | Assigned/authorized patient | No | Own explicitly shared summary only |
| Enter Diagnosis, odontogram findings, clinical notes | Yes for authorized visits | No | No |
| Create/sign prescription, treatment plan, referral | Yes for authorized visits | No | No |
| Read private clinician drafts | Author/authorized doctors | No | No |
| Publish selected care info for patient | Doctor | No | No |
| Read published care info | Authorized doctor | No unless operationally needed | Own linked record only |
| App-wide admin/manager finance reports | No | No | No |
| Provision staff users | Primary Doctor with explicit permission | No | No |

- Enforce permissions in **ASP.NET Core policies, query scoping, and business services**. UI visibility is not authorization.
- Staff login uses secure session/cookie with expiry, rate limits, CSRF and strong password handling; do not expose demo passwords publicly.
- Patient login: real one-time email challenge, securely generated/hashed, short expiry, one-use, resend cooldown, limited attempts, account-enumeration-safe responses, HTTPS, secure cookie. Never show the demo OTP in the real app.
- An email/phone may be shared by a household. Medical chart linking requires verified patient/guardian relationship **separate from OTP**.
- Patient audit: login, record reads, publications, changes. Clinical audit: author, created-at, changed-at, reason and retained prior versions.
- No medical data in log bodies, analytics, GitHub, email contents or external AI services.
- Use synthetic data for demo/tests; add real-data handling only after separate security/privacy assessment, backup and restore verification.
