# 01 — Shared Design System (One Visual Language)

**Reference visuals:** `previews/landing_preview.html`, `previews/doctor_workspace.html`, `previews/reception_workspace.html`, `previews/patient_portal.html`.

## Design direction
**Premium Medical, human-centered:** restrained sky-blue public hero with a subtle static 3D tooth; white backgrounds, navy typography and teal action controls in staff/patient workspaces. No neon UI, excessive glassmorphism, floating clutter, or medical information on the public hero.

## Tokens
| Token | Value | Use |
|---|---|---|
| `navy` | `#153448` | Headings, nav, key emphasis |
| `navyDark` | `#132E43` | Doctor/portal panels |
| `teal` | `#087E83` | Primary CTA |
| `tealHover` | `#07696F` | CTA hover |
| `sky` | `#E4F3F9` | Public hero background |
| `mint` | `#E7F5F1` | Selected/success-soft state |
| `canvas` | `#F6F9FA` | App page background |
| `surface` | `#FFFFFF` | Cards, forms, modals |
| `text` | `#173449` | Content |
| `muted` | `#667F8D` | Secondary content |
| `border` | `#DFE9EE` | Dividers, inputs |
| `error` | `#BF384B` | Validation and risk |
| `success` | `#18785F` | Confirmations |

Font: Inter → Segoe UI → system sans-serif. 8px spacing rhythm; 12px control radius; 18–20px card radius; 28px feature radius. Width: 1160px public, 1360px workspace. Control height **44px minimum**. No exact pixel perfection at expense of usability.

## Navigation and consistency
- Website: calm top navbar with **Book Appointment** primary; doctor/staff access secondary and discoverable. Dentist directory and Doctor Workspace explanation on the page.
- Staff: common app shell (left sidebar on desktop, menu drawer on phone); breadcrumb, title, primary action, role indicator.
- Patient: friendly navigation and clear upcoming appointment first, mobile-first cards.
- Status uses **label + color**, not color alone. Same action always has same label (`Check in`, `Send to doctor`, `Save draft`, `Finalize visit`).
- Primary buttons: one main action in each focused form. Secondary buttons neutral; destructive actions always explicit and explained.
- Use meaningful skeleton, no-results, disabled, inline-error, retry, saved, pending and session-expired states.

## Core components (shared React library)
`AppShell`, `PublicNavbar`, `PageHeader`, `PrimaryButton`, `SecondaryButton`, `StatusBadge`, `PatientIdentityCard`, `AllergyBanner`, `AppointmentCard`, `DoctorCard`, `SearchField`, `FilterSelect`, `DatePicker`, `TimeSlot`, `WizardSteps`, `ConfirmationDialog`, `EmptyState`, `ErrorState`, `Toast`, `OTPInput`, `ClinicalSelectChips`, `ToothSelector`, `AuditHistory`.

## UX rules that cannot be traded for visual polish
- Patient identity (name + stable ID) always visible while editing a visit.
- Allergy/history warnings always visible during diagnosis/prescribing; no invented drug interactions.
- Prefer chips/select/dropdowns for repeatable documentation, free text when nuanced notes are needed.
- Accessible keyboard focus, labels, semantic buttons, Escape-to-close, predictable back/next, no horizontal page overflow at 390px.
- Save draft before leaving clinical workspace (or warn about unsaved changes). No silent loss or success claims.
- Real 3D odontogram must have doctor-verified FDI mapping, rotate/zoom/select, lazy-load, and **accessible 2D fallback**.
- Respect reduced-motion settings. Public hero tooth is decorative, not a medical diagnostic graphic.
- Prototype has synthetic people; replace invented testimonials/claims with approved content only.
