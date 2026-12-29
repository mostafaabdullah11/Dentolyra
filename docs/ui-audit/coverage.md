# Coverage and measurements

See [the audit](../../UI_UX_AUDIT.md) for interpretation. Edge, synthetic data, 29 December 2026. Each row covers English light and Arabic dark at 1366, 820, 390 and 320 CSS pixels wide, each 900 high. Height is document height. Overflow gives the largest positive document overflow in the eight fresh-state checks. Local scroll shows horizontal scroll areas at 390 in each language, with content / visible widths in pixels. Automated findings use WCAG 2.1 A and AA axe tags at 390. A dash means no hit in that sample.

**Separate populated state** — The Doctor Visits row below is the fresh seed. After the full journey suite created additional records, that page overflowed by 7 px in English and 41 px in Arabic. See [English](history-en.jpg) and [Arabic](history-ar.jpg).

## Doctor

| View | Height at 390 EN / AR | Overflow | Local scroll EN / AR | axe at 390 |
|---|---:|---:|---|---|
| home | 2404 / 2462 | 0 | – · – | – |
| patients | 1713 / 1735 | 0 | – · – | – |
| schedule | 4217 / 4241 | 0 | – · – | – |
| follow-ups | 934 / 955 | 0 | – · – | – |
| messages | 900 / 900 | 0 | – · – | – |
| medicines | 1255 / 1221 | 0 | – · – | – |
| templates | 1369 / 1401 | 0 | – · – | – |
| team | 1852 / 1890 | 0 | – · – | – |
| terminology | 3164 / 3212 | 0 | – · – | – |
| consent-forms | 1207 / 1179 | 0 | – · – | – |
| audit | 2750 / 6447 | 0 | – · – | – |
| account | 1399 / 1407 | 0 | – · – | – |
| timeline | 8137 / 8026 | 0 | – · – | – |
| chart | 4601 / 4520 | 0 | 604/298 + 604/298 · 604/298 + 604/298 | – |
| perio | 5202 / 5145 | 0 | 680/298 · 680/298 | – |
| specialty | 3302 / 3188 | 0 | – · – | – |
| visits | 3901 / 3788 | 0 | – · – | – |
| plans | 3441 / 3329 | 0 | – · – | – |
| images | 5235 / 5135 | 0 | – · – | – |
| scans | 4352 / 4274 | 0 | – · – | – |

## Reception

| View | Height at 390 EN / AR | Overflow | Local scroll EN / AR | axe at 390 |
|---|---:|---:|---|---|
| home | 3337 / 3482 | 0 | – · – | – |
| calendar | 1328 / 1327 | 0 | 640/346 · 640/346 | – |
| patients | 2041 / 2110 | 0 | – · – | – |
| check-in | 2679 / 2701 | 0 | – · – | – |
| follow-ups | 998 / 981 | 0 | – · – | – |
| messages | 900 / 900 | 0 | – · – | – |
| billing | 900 / 900 | 0 | 437/348 · 406/348 | – |
| insurance | 900 / 900 | 0 | – · – | – |
| supplies | 1257 / 1301 | 0 | – · – | – |
| account | 1399 / 1407 | 0 | – · – | – |

## Patient

| View | Height at 390 EN / AR | Overflow | Local scroll EN / AR | axe at 390 |
|---|---:|---:|---|---|
| home | 1568 / 1526 | 0 | – · – | – |
| appointments | 900 / 900 | 0 | – · – | – |
| messages | 900 / 900 | 0 | – · – | – |
| forms | 1023 / 1016 | 0 | – · – | – |
| care-plan | 900 / 900 | 0 | – · – | – |
| images | 900 / 900 | 0 | – · – | – |
| prescriptions | 900 / 900 | 0 | – · – | – |
| bills | 947 / 1004 | 0 | – · – | – |
| profile | 1737 / 1717 | 0 | – · – | – |
| book | 997 / 995 | 0 | – · – | – |

## Manager

| View | Height at 390 EN / AR | Overflow | Local scroll EN / AR | axe at 390 |
|---|---:|---:|---|---|
| home | 1522 / 1549 | 0 | – · – | – |
| reports | 2402 / 2435 | 0 | – · – | – |
| billing | 900 / 900 | 0 | 437/348 · 406/348 | – |
| insurance | 900 / 900 | 0 | – · – | – |
| expenses | 1266 / 1290 | 0 | – · – | – |
| team-pay | 1563 / 1631 | 0 | – · – | – |
| supplies | 1305 / 1349 | 0 | – · – | – |
| settings | 2903 / 2961 | 0 | 492/348 · 479/348 | – |
| account | 1399 / 1407 | 0 | – · – | – |

## Public

| View | Height at 390 EN / AR | Overflow | Local scroll EN / AR | axe at 390 |
|---|---:|---:|---|---|
| home | 6168 / 6183 | 0 | – · – | – |
| book | 1797 / 1819 | 0 | – · – | – |
| sign-in | 900 / 900 | 0 | – · – | – |
| verify | 987 / 989 | 0 | – · – | – |
| sign-in-as-patient | 900 / 900 | 0 | – · – | – |
| not-found | 1252 / 1261 | 0 | – · – | – |

## Design

| View | Height at 390 EN / AR | Overflow | Local scroll EN / AR | axe at 390 |
|---|---:|---:|---|---|
| doctor-dashboard | 3610 / 3561 | 0 | – · – | – |
| reception-dashboard | 3918 / 3785 | 0 | – · – | link-name, link-name |
| patient-dashboard | 3265 / 3155 | 0 | – · – | link-name, link-name |
| index | 4123 / 4230 | 0 | – · – | – |
| book | 900 / 900 | 0 | – · – | – |
| sign-in | 900 / 920 | 0 | – · – | – |
| design-system | 4148 / 4022 | 0 | – · – | – |
| doctor-dental-chart | 2376 / 2228 | 0 | 760/315 · 760/315 | – |
| reception-queue | 2994 / 2995 | 0 | – · – | link-name, link-name |
| patient-appointments | 2735 / 2633 | 0 | – · – | link-name, link-name |

## Reference inventory

A separate 390 × 844 check loaded all 41 HTML paths in each of the four folders. Columns show direction and document overflow. It did not exercise each control.

| Prototype path | EN | EN dark | AR | AR dark |
|---|---|---|---|---|
| book.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| design-system.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| doctor/dashboard.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| doctor/dental-chart.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| doctor/diagnosis.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| doctor/follow-up.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| doctor/imaging.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| doctor/notifications.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| doctor/patient-1024.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| doctor/patient-1031.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| doctor/patient-1038.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| doctor/patient-1042.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| doctor/patient-1047.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| doctor/patient-1050.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| doctor/patients.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| doctor/prescriptions.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| doctor/schedule.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| doctor/settings.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| doctor/treatment-planning.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| index.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| patient/appointments.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| patient/billing.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| patient/dashboard.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| patient/documents.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| patient/invoice.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| patient/messages.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| patient/records.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| patient/settings.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| patient/treatment.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| reception/appointments.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| reception/billing.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| reception/communication.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| reception/dashboard.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| reception/invoice.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| reception/notifications.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| reception/queue.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| reception/registration.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| reception/reports.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| reception/settings.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| reception/staff.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |
| sign-in.html | ltr · 0 px | ltr · 0 px | rtl · 0 px | rtl · 0 px |

## Frontend source inventory

Non-test files in apps/web/src. Lexical counts identify code to inspect. They do not establish runtime cost or defects. Sample controls count Button, button, input, select, TextField, Link and textarea tags.

| File | Lines | useEffect | useAsync | map calls | Forms | Sample controls | 6-digit hex literals |
|---|---:|---:|---:|---:|---:|---:|---:|
| [App.tsx](../../apps/web/src/App.tsx) | 197 | 0 | 0 | 0 | 0 | 0 | 0 |
| [auth/AuthContext.tsx](../../apps/web/src/auth/AuthContext.tsx) | 145 | 3 | 0 | 0 | 0 | 0 | 0 |
| [auth/RequireRole.tsx](../../apps/web/src/auth/RequireRole.tsx) | 35 | 0 | 0 | 0 | 0 | 0 | 0 |
| [auth/roles.ts](../../apps/web/src/auth/roles.ts) | 26 | 0 | 0 | 0 | 0 | 0 | 0 |
| [components/domain/AppointmentState.tsx](../../apps/web/src/components/domain/AppointmentState.tsx) | 18 | 0 | 0 | 0 | 0 | 0 | 0 |
| [components/domain/Clinical.tsx](../../apps/web/src/components/domain/Clinical.tsx) | 108 | 0 | 0 | 1 | 0 | 0 | 0 |
| [components/domain/DidYouMean.tsx](../../apps/web/src/components/domain/DidYouMean.tsx) | 17 | 0 | 0 | 1 | 0 | 1 | 0 |
| [components/domain/DoctorCard.tsx](../../apps/web/src/components/domain/DoctorCard.tsx) | 24 | 0 | 0 | 0 | 0 | 0 | 0 |
| [components/domain/EntrySource.tsx](../../apps/web/src/components/domain/EntrySource.tsx) | 12 | 0 | 0 | 0 | 0 | 1 | 0 |
| [components/domain/LabelQuotes.tsx](../../apps/web/src/components/domain/LabelQuotes.tsx) | 33 | 0 | 0 | 1 | 0 | 0 | 0 |
| [components/domain/MedicineField.tsx](../../apps/web/src/components/domain/MedicineField.tsx) | 186 | 1 | 0 | 3 | 0 | 1 | 0 |
| [components/domain/StatusBadge.tsx](../../apps/web/src/components/domain/StatusBadge.tsx) | 25 | 0 | 0 | 0 | 0 | 0 | 0 |
| [components/domain/ToothChart.tsx](../../apps/web/src/components/domain/ToothChart.tsx) | 204 | 0 | 0 | 3 | 0 | 1 | 0 |
| [components/layout/AuthFrame.tsx](../../apps/web/src/components/layout/AuthFrame.tsx) | 44 | 0 | 0 | 0 | 0 | 0 | 0 |
| [components/layout/navigation.ts](../../apps/web/src/components/layout/navigation.ts) | 99 | 0 | 0 | 0 | 0 | 0 | 0 |
| [components/layout/PublicLayout.tsx](../../apps/web/src/components/layout/PublicLayout.tsx) | 109 | 2 | 0 | 1 | 0 | 11 | 0 |
| [components/layout/WorkspaceLayout.tsx](../../apps/web/src/components/layout/WorkspaceLayout.tsx) | 261 | 2 | 0 | 3 | 0 | 5 | 0 |
| [components/ui/Avatar.tsx](../../apps/web/src/components/ui/Avatar.tsx) | 44 | 0 | 0 | 1 | 0 | 0 | 0 |
| [components/ui/Button.tsx](../../apps/web/src/components/ui/Button.tsx) | 52 | 0 | 0 | 0 | 0 | 1 | 0 |
| [components/ui/Choice.tsx](../../apps/web/src/components/ui/Choice.tsx) | 203 | 1 | 0 | 4 | 0 | 4 | 0 |
| [components/ui/DateNav.tsx](../../apps/web/src/components/ui/DateNav.tsx) | 28 | 0 | 0 | 0 | 0 | 4 | 0 |
| [components/ui/Dialog.tsx](../../apps/web/src/components/ui/Dialog.tsx) | 110 | 1 | 0 | 1 | 0 | 1 | 0 |
| [components/ui/Display.tsx](../../apps/web/src/components/ui/Display.tsx) | 159 | 0 | 0 | 2 | 0 | 0 | 0 |
| [components/ui/Field.tsx](../../apps/web/src/components/ui/Field.tsx) | 212 | 0 | 0 | 1 | 0 | 5 | 0 |
| [components/ui/Icon.tsx](../../apps/web/src/components/ui/Icon.tsx) | 93 | 0 | 0 | 0 | 0 | 0 | 0 |
| [components/ui/LanguageSwitch.tsx](../../apps/web/src/components/ui/LanguageSwitch.tsx) | 17 | 0 | 0 | 0 | 0 | 1 | 0 |
| [components/ui/LeaveGuard.tsx](../../apps/web/src/components/ui/LeaveGuard.tsx) | 55 | 0 | 0 | 0 | 0 | 3 | 0 |
| [components/ui/Logo.tsx](../../apps/web/src/components/ui/Logo.tsx) | 25 | 0 | 0 | 0 | 0 | 1 | 0 |
| [components/ui/QrCode.tsx](../../apps/web/src/components/ui/QrCode.tsx) | 24 | 0 | 0 | 1 | 0 | 0 | 0 |
| [components/ui/ScrollBox.tsx](../../apps/web/src/components/ui/ScrollBox.tsx) | 29 | 1 | 0 | 0 | 0 | 0 | 0 |
| [components/ui/States.tsx](../../apps/web/src/components/ui/States.tsx) | 94 | 0 | 0 | 0 | 0 | 1 | 0 |
| [components/ui/Table.tsx](../../apps/web/src/components/ui/Table.tsx) | 61 | 0 | 0 | 3 | 0 | 0 | 0 |
| [components/ui/ThemeSwitch.tsx](../../apps/web/src/components/ui/ThemeSwitch.tsx) | 85 | 1 | 0 | 1 | 0 | 2 | 0 |
| [components/ui/Toast.tsx](../../apps/web/src/components/ui/Toast.tsx) | 50 | 0 | 0 | 1 | 0 | 1 | 0 |
| [components/ui/useFocusTrap.ts](../../apps/web/src/components/ui/useFocusTrap.ts) | 25 | 1 | 0 | 0 | 0 | 0 | 0 |
| [data/business.ts](../../apps/web/src/data/business.ts) | 384 | 0 | 0 | 2 | 0 | 0 | 0 |
| [data/care.ts](../../apps/web/src/data/care.ts) | 247 | 0 | 0 | 0 | 0 | 0 | 0 |
| [data/catalog.ts](../../apps/web/src/data/catalog.ts) | 22 | 0 | 0 | 1 | 0 | 0 | 0 |
| [data/clinicClock.ts](../../apps/web/src/data/clinicClock.ts) | 127 | 2 | 0 | 0 | 0 | 0 | 0 |
| [data/dates.ts](../../apps/web/src/data/dates.ts) | 81 | 0 | 0 | 3 | 0 | 0 | 0 |
| [data/drugs.ts](../../apps/web/src/data/drugs.ts) | 88 | 0 | 0 | 0 | 0 | 0 | 0 |
| [data/endpoints.ts](../../apps/web/src/data/endpoints.ts) | 1002 | 0 | 0 | 1 | 0 | 0 | 0 |
| [data/model.ts](../../apps/web/src/data/model.ts) | 184 | 0 | 0 | 0 | 0 | 0 | 0 |
| [data/useReference.ts](../../apps/web/src/data/useReference.ts) | 37 | 0 | 1 | 0 | 0 | 0 | 0 |
| [features/access/PortalAccess.tsx](../../apps/web/src/features/access/PortalAccess.tsx) | 119 | 0 | 0 | 2 | 0 | 6 | 0 |
| [features/account/TwoStep.tsx](../../apps/web/src/features/account/TwoStep.tsx) | 305 | 0 | 1 | 1 | 4 | 20 | 0 |
| [features/alerts/AlertsBell.tsx](../../apps/web/src/features/alerts/AlertsBell.tsx) | 196 | 4 | 0 | 6 | 0 | 6 | 0 |
| [features/booking/BookingWizard.tsx](../../apps/web/src/features/booking/BookingWizard.tsx) | 396 | 1 | 0 | 4 | 0 | 13 | 0 |
| [features/booking/SlotPicker.tsx](../../apps/web/src/features/booking/SlotPicker.tsx) | 93 | 1 | 1 | 1 | 0 | 1 | 0 |
| [features/business/attention.ts](../../apps/web/src/features/business/attention.ts) | 29 | 0 | 0 | 0 | 0 | 0 | 0 |
| [features/business/BillingDialogs.tsx](../../apps/web/src/features/business/BillingDialogs.tsx) | 537 | 7 | 1 | 7 | 6 | 24 | 0 |
| [features/business/BillingPages.tsx](../../apps/web/src/features/business/BillingPages.tsx) | 1011 | 3 | 8 | 12 | 0 | 43 | 0 |
| [features/business/ChairsSection.tsx](../../apps/web/src/features/business/ChairsSection.tsx) | 137 | 0 | 2 | 3 | 1 | 5 | 0 |
| [features/business/Charts.tsx](../../apps/web/src/features/business/Charts.tsx) | 179 | 1 | 0 | 15 | 0 | 0 | 7 |
| [features/business/common.tsx](../../apps/web/src/features/business/common.tsx) | 251 | 3 | 1 | 3 | 1 | 6 | 0 |
| [features/business/FiguresTable.tsx](../../apps/web/src/features/business/FiguresTable.tsx) | 29 | 0 | 0 | 3 | 0 | 0 | 0 |
| [features/business/InsurancePage.tsx](../../apps/web/src/features/business/InsurancePage.tsx) | 323 | 1 | 2 | 1 | 4 | 14 | 0 |
| [features/business/ManagerPages.tsx](../../apps/web/src/features/business/ManagerPages.tsx) | 465 | 0 | 5 | 17 | 1 | 14 | 0 |
| [features/business/SettingsPage.tsx](../../apps/web/src/features/business/SettingsPage.tsx) | 556 | 1 | 8 | 6 | 4 | 22 | 0 |
| [features/business/SuppliesPage.tsx](../../apps/web/src/features/business/SuppliesPage.tsx) | 1292 | 2 | 14 | 20 | 13 | 65 | 0 |
| [features/business/TeamPages.tsx](../../apps/web/src/features/business/TeamPages.tsx) | 752 | 1 | 6 | 7 | 5 | 39 | 0 |
| [features/chart/chartModel.ts](../../apps/web/src/features/chart/chartModel.ts) | 333 | 0 | 0 | 3 | 0 | 0 | 0 |
| [features/chart/ChartStep.tsx](../../apps/web/src/features/chart/ChartStep.tsx) | 456 | 1 | 0 | 17 | 0 | 10 | 0 |
| [features/chart/PatientChartView.tsx](../../apps/web/src/features/chart/PatientChartView.tsx) | 204 | 2 | 1 | 8 | 0 | 1 | 0 |
| [features/chart/ToothFigure.tsx](../../apps/web/src/features/chart/ToothFigure.tsx) | 174 | 0 | 0 | 5 | 0 | 0 | 0 |
| [features/drugs/drugKind.ts](../../apps/web/src/features/drugs/drugKind.ts) | 110 | 0 | 0 | 1 | 0 | 0 | 0 |
| [features/drugs/MedicinesPage.tsx](../../apps/web/src/features/drugs/MedicinesPage.tsx) | 599 | 3 | 4 | 14 | 0 | 11 | 0 |
| [features/explain/ExplainPage.tsx](../../apps/web/src/features/explain/ExplainPage.tsx) | 302 | 1 | 1 | 6 | 0 | 9 | 0 |
| [features/explain/PortalExplanations.tsx](../../apps/web/src/features/explain/PortalExplanations.tsx) | 26 | 0 | 1 | 1 | 0 | 0 | 0 |
| [features/find/places.ts](../../apps/web/src/features/find/places.ts) | 53 | 0 | 0 | 0 | 0 | 0 | 0 |
| [features/find/QuickFind.tsx](../../apps/web/src/features/find/QuickFind.tsx) | 276 | 5 | 0 | 14 | 0 | 2 | 0 |
| [features/forms/FormViews.tsx](../../apps/web/src/features/forms/FormViews.tsx) | 40 | 0 | 0 | 0 | 0 | 0 | 0 |
| [features/forms/healthForm.ts](../../apps/web/src/features/forms/healthForm.ts) | 64 | 0 | 0 | 5 | 0 | 0 | 0 |
| [features/forms/PatientForms.tsx](../../apps/web/src/features/forms/PatientForms.tsx) | 401 | 0 | 4 | 4 | 2 | 17 | 0 |
| [features/forms/StaffForms.tsx](../../apps/web/src/features/forms/StaffForms.tsx) | 416 | 0 | 5 | 3 | 1 | 15 | 0 |
| [features/imaging/AnnotationLayer.tsx](../../apps/web/src/features/imaging/AnnotationLayer.tsx) | 199 | 0 | 0 | 6 | 0 | 0 | 0 |
| [features/imaging/annotations.ts](../../apps/web/src/features/imaging/annotations.ts) | 171 | 0 | 0 | 7 | 0 | 0 | 0 |
| [features/imaging/compare.ts](../../apps/web/src/features/imaging/compare.ts) | 183 | 0 | 0 | 1 | 0 | 0 | 0 |
| [features/imaging/decode.ts](../../apps/web/src/features/imaging/decode.ts) | 56 | 1 | 0 | 0 | 0 | 0 | 0 |
| [features/imaging/dicom.ts](../../apps/web/src/features/imaging/dicom.ts) | 653 | 0 | 0 | 1 | 0 | 0 | 0 |
| [features/imaging/ImageCompare.tsx](../../apps/web/src/features/imaging/ImageCompare.tsx) | 786 | 7 | 3 | 7 | 0 | 15 | 0 |
| [features/imaging/ImageLibrary.tsx](../../apps/web/src/features/imaging/ImageLibrary.tsx) | 807 | 0 | 1 | 11 | 3 | 18 | 0 |
| [features/imaging/ImageMount.tsx](../../apps/web/src/features/imaging/ImageMount.tsx) | 124 | 0 | 0 | 6 | 0 | 3 | 0 |
| [features/imaging/ImagePanels.tsx](../../apps/web/src/features/imaging/ImagePanels.tsx) | 276 | 0 | 0 | 4 | 0 | 13 | 0 |
| [features/imaging/ImageShare.tsx](../../apps/web/src/features/imaging/ImageShare.tsx) | 380 | 2 | 0 | 3 | 2 | 8 | 0 |
| [features/imaging/ImageViewer.tsx](../../apps/web/src/features/imaging/ImageViewer.tsx) | 999 | 8 | 4 | 9 | 1 | 18 | 0 |
| [features/imaging/imagingApi.ts](../../apps/web/src/features/imaging/imagingApi.ts) | 322 | 0 | 0 | 1 | 0 | 0 | 0 |
| [features/imaging/mount.ts](../../apps/web/src/features/imaging/mount.ts) | 166 | 0 | 0 | 3 | 0 | 0 | 0 |
| [features/imaging/portalImages.ts](../../apps/web/src/features/imaging/portalImages.ts) | 92 | 0 | 0 | 2 | 0 | 0 | 0 |
| [features/imaging/PortalImageViewer.tsx](../../apps/web/src/features/imaging/PortalImageViewer.tsx) | 411 | 1 | 3 | 0 | 0 | 9 | 0 |
| [features/imaging/renderer.ts](../../apps/web/src/features/imaging/renderer.ts) | 523 | 0 | 0 | 0 | 0 | 0 | 0 |
| [features/imaging/stage.ts](../../apps/web/src/features/imaging/stage.ts) | 29 | 0 | 0 | 0 | 0 | 0 | 0 |
| [features/imaging/ToothImages.tsx](../../apps/web/src/features/imaging/ToothImages.tsx) | 67 | 0 | 1 | 1 | 0 | 4 | 0 |
| [features/imaging/useLayer.ts](../../apps/web/src/features/imaging/useLayer.ts) | 45 | 2 | 0 | 0 | 0 | 0 | 0 |
| [features/imaging/viewTransform.ts](../../apps/web/src/features/imaging/viewTransform.ts) | 61 | 0 | 0 | 0 | 0 | 0 | 0 |
| [features/messages/Messages.tsx](../../apps/web/src/features/messages/Messages.tsx) | 554 | 3 | 5 | 6 | 3 | 17 | 0 |
| [features/messages/waiting.ts](../../apps/web/src/features/messages/waiting.ts) | 41 | 2 | 0 | 1 | 0 | 0 | 0 |
| [features/odontogram/anatomy.ts](../../apps/web/src/features/odontogram/anatomy.ts) | 506 | 0 | 0 | 3 | 0 | 0 | 0 |
| [features/odontogram/gingiva.ts](../../apps/web/src/features/odontogram/gingiva.ts) | 193 | 0 | 0 | 1 | 0 | 0 | 0 |
| [features/odontogram/layout.ts](../../apps/web/src/features/odontogram/layout.ts) | 265 | 0 | 0 | 1 | 0 | 0 | 0 |
| [features/odontogram/Odontogram3D.tsx](../../apps/web/src/features/odontogram/Odontogram3D.tsx) | 299 | 9 | 0 | 1 | 0 | 10 | 0 |
| [features/odontogram/scene3d.ts](../../apps/web/src/features/odontogram/scene3d.ts) | 840 | 0 | 0 | 6 | 0 | 0 | 15 |
| [features/odontogram/webgl.ts](../../apps/web/src/features/odontogram/webgl.ts) | 9 | 0 | 0 | 0 | 0 | 0 | 0 |
| [features/perio/PerioChart.tsx](../../apps/web/src/features/perio/PerioChart.tsx) | 707 | 2 | 0 | 14 | 0 | 6 | 0 |
| [features/perio/PerioHistory.tsx](../../apps/web/src/features/perio/PerioHistory.tsx) | 98 | 0 | 1 | 2 | 0 | 1 | 0 |
| [features/perio/perioModel.ts](../../apps/web/src/features/perio/perioModel.ts) | 473 | 0 | 0 | 7 | 0 | 0 | 0 |
| [features/perio/PerioSection.tsx](../../apps/web/src/features/perio/PerioSection.tsx) | 96 | 0 | 0 | 0 | 0 | 4 | 0 |
| [features/plans/PatientPlans.tsx](../../apps/web/src/features/plans/PatientPlans.tsx) | 67 | 0 | 1 | 1 | 0 | 3 | 0 |
| [features/plans/PlanPage.tsx](../../apps/web/src/features/plans/PlanPage.tsx) | 784 | 0 | 2 | 23 | 0 | 28 | 0 |
| [features/plans/PortalPlans.tsx](../../apps/web/src/features/plans/PortalPlans.tsx) | 71 | 0 | 0 | 3 | 0 | 0 | 0 |
| [features/plans/SignaturePad.tsx](../../apps/web/src/features/plans/SignaturePad.tsx) | 88 | 1 | 0 | 0 | 0 | 1 | 1 |
| [features/print/BusinessPrint.tsx](../../apps/web/src/features/print/BusinessPrint.tsx) | 278 | 0 | 4 | 4 | 0 | 0 | 0 |
| [features/print/PerioPrint.tsx](../../apps/web/src/features/print/PerioPrint.tsx) | 128 | 0 | 0 | 8 | 0 | 0 | 0 |
| [features/print/PrintPages.tsx](../../apps/web/src/features/print/PrintPages.tsx) | 341 | 0 | 3 | 4 | 0 | 3 | 0 |
| [features/reception/queue.ts](../../apps/web/src/features/reception/queue.ts) | 67 | 0 | 0 | 0 | 0 | 0 | 0 |
| [features/reception/ReceptionDialogs.tsx](../../apps/web/src/features/reception/ReceptionDialogs.tsx) | 914 | 1 | 6 | 11 | 0 | 50 | 0 |
| [features/reception/TimeOffPanel.tsx](../../apps/web/src/features/reception/TimeOffPanel.tsx) | 155 | 0 | 1 | 2 | 0 | 8 | 0 |
| [features/records/AskRecord.tsx](../../apps/web/src/features/records/AskRecord.tsx) | 194 | 1 | 0 | 5 | 1 | 6 | 0 |
| [features/scans/scanApi.ts](../../apps/web/src/features/scans/scanApi.ts) | 104 | 0 | 0 | 1 | 0 | 0 | 0 |
| [features/scans/scanGeometry.ts](../../apps/web/src/features/scans/scanGeometry.ts) | 610 | 0 | 0 | 6 | 0 | 0 | 4 |
| [features/scans/ScanLibrary.tsx](../../apps/web/src/features/scans/ScanLibrary.tsx) | 426 | 0 | 1 | 2 | 2 | 10 | 0 |
| [features/scans/scanScene.ts](../../apps/web/src/features/scans/scanScene.ts) | 618 | 0 | 0 | 1 | 0 | 0 | 7 |
| [features/scans/ScanViewer.tsx](../../apps/web/src/features/scans/ScanViewer.tsx) | 905 | 16 | 1 | 11 | 0 | 12 | 2 |
| [features/scans/scanWorker.ts](../../apps/web/src/features/scans/scanWorker.ts) | 77 | 0 | 0 | 0 | 0 | 0 | 0 |
| [features/scans/scanWorkerClient.ts](../../apps/web/src/features/scans/scanWorkerClient.ts) | 66 | 0 | 0 | 0 | 0 | 0 | 0 |
| [features/section/Cutaway3D.tsx](../../apps/web/src/features/section/Cutaway3D.tsx) | 117 | 2 | 0 | 1 | 0 | 0 | 0 |
| [features/section/cutawayScene.ts](../../apps/web/src/features/section/cutawayScene.ts) | 430 | 0 | 0 | 4 | 0 | 0 | 0 |
| [features/section/ExplainMode.tsx](../../apps/web/src/features/section/ExplainMode.tsx) | 280 | 2 | 0 | 3 | 0 | 10 | 0 |
| [features/section/sectionColors.ts](../../apps/web/src/features/section/sectionColors.ts) | 56 | 0 | 0 | 0 | 0 | 0 | 36 |
| [features/section/sectionGeometry.ts](../../apps/web/src/features/section/sectionGeometry.ts) | 968 | 0 | 0 | 38 | 0 | 0 | 0 |
| [features/section/sectionModel.ts](../../apps/web/src/features/section/sectionModel.ts) | 371 | 0 | 0 | 4 | 0 | 0 | 0 |
| [features/section/SectionPanel.tsx](../../apps/web/src/features/section/SectionPanel.tsx) | 163 | 1 | 0 | 2 | 0 | 5 | 0 |
| [features/section/ToothSection.tsx](../../apps/web/src/features/section/ToothSection.tsx) | 176 | 0 | 0 | 12 | 0 | 0 | 0 |
| [features/specialty/forms.ts](../../apps/web/src/features/specialty/forms.ts) | 21 | 0 | 0 | 0 | 0 | 0 | 0 |
| [features/specialty/specialtyActions.ts](../../apps/web/src/features/specialty/specialtyActions.ts) | 108 | 0 | 0 | 9 | 0 | 0 | 0 |
| [features/specialty/SpecialtyFacts.tsx](../../apps/web/src/features/specialty/SpecialtyFacts.tsx) | 231 | 0 | 3 | 7 | 0 | 4 | 0 |
| [features/specialty/SpecialtyFields.tsx](../../apps/web/src/features/specialty/SpecialtyFields.tsx) | 233 | 0 | 0 | 9 | 0 | 11 | 0 |
| [features/specialty/SpecialtyHistory.tsx](../../apps/web/src/features/specialty/SpecialtyHistory.tsx) | 204 | 1 | 1 | 12 | 0 | 3 | 0 |
| [features/specialty/specialtyModel.ts](../../apps/web/src/features/specialty/specialtyModel.ts) | 398 | 0 | 0 | 12 | 0 | 0 | 0 |
| [features/specialty/SpecialtyStep.tsx](../../apps/web/src/features/specialty/SpecialtyStep.tsx) | 564 | 1 | 0 | 17 | 0 | 15 | 0 |
| [features/specialty/TrendChart.tsx](../../apps/web/src/features/specialty/TrendChart.tsx) | 77 | 0 | 0 | 7 | 0 | 0 | 0 |
| [features/templates/applyTemplate.ts](../../apps/web/src/features/templates/applyTemplate.ts) | 151 | 0 | 0 | 7 | 0 | 0 | 0 |
| [features/templates/TemplateDialog.tsx](../../apps/web/src/features/templates/TemplateDialog.tsx) | 226 | 0 | 1 | 6 | 0 | 5 | 0 |
| [features/timeline/PatientTimeline.tsx](../../apps/web/src/features/timeline/PatientTimeline.tsx) | 187 | 2 | 0 | 4 | 0 | 8 | 0 |
| [features/visit/AssistantPanel.tsx](../../apps/web/src/features/visit/AssistantPanel.tsx) | 432 | 1 | 1 | 7 | 0 | 12 | 0 |
| [features/visit/draftBackup.ts](../../apps/web/src/features/visit/draftBackup.ts) | 60 | 0 | 0 | 0 | 0 | 0 | 0 |
| [features/visit/ExamStep.tsx](../../apps/web/src/features/visit/ExamStep.tsx) | 150 | 0 | 0 | 4 | 0 | 7 | 0 |
| [features/visit/HistoryEditor.tsx](../../apps/web/src/features/visit/HistoryEditor.tsx) | 133 | 0 | 0 | 2 | 0 | 8 | 0 |
| [features/visit/SoapNote.tsx](../../apps/web/src/features/visit/SoapNote.tsx) | 159 | 0 | 0 | 14 | 0 | 0 | 0 |
| [features/visit/visitDraft.ts](../../apps/web/src/features/visit/visitDraft.ts) | 236 | 0 | 0 | 3 | 0 | 0 | 0 |
| [features/visit/VisitSteps.tsx](../../apps/web/src/features/visit/VisitSteps.tsx) | 734 | 1 | 0 | 30 | 0 | 15 | 0 |
| [features/visit/VisitWorkspace.tsx](../../apps/web/src/features/visit/VisitWorkspace.tsx) | 547 | 2 | 3 | 5 | 0 | 20 | 0 |
| [features/voice/audio.ts](../../apps/web/src/features/voice/audio.ts) | 34 | 0 | 0 | 0 | 0 | 0 | 0 |
| [features/voice/TranscriptReview.tsx](../../apps/web/src/features/voice/TranscriptReview.tsx) | 52 | 0 | 0 | 4 | 0 | 5 | 0 |
| [features/voice/useRecorder.ts](../../apps/web/src/features/voice/useRecorder.ts) | 157 | 1 | 0 | 1 | 0 | 0 | 0 |
| [features/voice/VoiceCharting.tsx](../../apps/web/src/features/voice/VoiceCharting.tsx) | 149 | 0 | 0 | 7 | 0 | 4 | 0 |
| [features/voice/VoiceRecorder.tsx](../../apps/web/src/features/voice/VoiceRecorder.tsx) | 130 | 1 | 1 | 0 | 0 | 7 | 0 |
| [i18n/ar.ts](../../apps/web/src/i18n/ar.ts) | 7161 | 0 | 0 | 0 | 0 | 0 | 0 |
| [i18n/language.ts](../../apps/web/src/i18n/language.ts) | 51 | 0 | 0 | 0 | 0 | 0 | 0 |
| [i18n/text.ts](../../apps/web/src/i18n/text.ts) | 196 | 0 | 0 | 8 | 0 | 0 | 0 |
| [lib/api.ts](../../apps/web/src/lib/api.ts) | 156 | 0 | 0 | 2 | 0 | 0 | 0 |
| [lib/audit.ts](../../apps/web/src/lib/audit.ts) | 393 | 0 | 0 | 2 | 0 | 0 | 0 |
| [lib/calendarFile.ts](../../apps/web/src/lib/calendarFile.ts) | 82 | 0 | 0 | 1 | 0 | 0 | 0 |
| [lib/money.ts](../../apps/web/src/lib/money.ts) | 44 | 0 | 0 | 0 | 0 | 0 | 0 |
| [lib/serviceArt.ts](../../apps/web/src/lib/serviceArt.ts) | 16 | 0 | 0 | 0 | 0 | 0 | 0 |
| [lib/theme.ts](../../apps/web/src/lib/theme.ts) | 68 | 0 | 0 | 0 | 0 | 0 | 2 |
| [lib/transfer.ts](../../apps/web/src/lib/transfer.ts) | 92 | 0 | 0 | 0 | 0 | 0 | 0 |
| [lib/useAsync.ts](../../apps/web/src/lib/useAsync.ts) | 35 | 1 | 0 | 0 | 0 | 0 | 0 |
| [lib/useInterval.ts](../../apps/web/src/lib/useInterval.ts) | 13 | 1 | 0 | 0 | 0 | 0 | 0 |
| [lib/useMedia.ts](../../apps/web/src/lib/useMedia.ts) | 13 | 0 | 0 | 0 | 0 | 0 | 0 |
| [lib/validation.ts](../../apps/web/src/lib/validation.ts) | 28 | 0 | 0 | 0 | 0 | 0 | 0 |
| [main.tsx](../../apps/web/src/main.tsx) | 27 | 0 | 0 | 0 | 0 | 0 | 0 |
| [pages/AccountPages.tsx](../../apps/web/src/pages/AccountPages.tsx) | 244 | 0 | 0 | 0 | 3 | 14 | 0 |
| [pages/chunk.tsx](../../apps/web/src/pages/chunk.tsx) | 36 | 0 | 0 | 0 | 0 | 0 | 0 |
| [pages/doctor/AdminPages.tsx](../../apps/web/src/pages/doctor/AdminPages.tsx) | 625 | 0 | 8 | 4 | 0 | 29 | 0 |
| [pages/doctor/DoctorPages.tsx](../../apps/web/src/pages/doctor/DoctorPages.tsx) | 785 | 2 | 8 | 19 | 2 | 18 | 0 |
| [pages/doctor/doctorShared.tsx](../../apps/web/src/pages/doctor/doctorShared.tsx) | 59 | 0 | 0 | 0 | 0 | 4 | 0 |
| [pages/doctor/DoctorToday.tsx](../../apps/web/src/pages/doctor/DoctorToday.tsx) | 157 | 0 | 2 | 3 | 0 | 1 | 0 |
| [pages/doctor/TemplatesPage.tsx](../../apps/web/src/pages/doctor/TemplatesPage.tsx) | 364 | 0 | 1 | 14 | 0 | 14 | 0 |
| [pages/doctor/TerminologyPage.tsx](../../apps/web/src/pages/doctor/TerminologyPage.tsx) | 251 | 0 | 1 | 5 | 0 | 8 | 0 |
| [pages/doctor/VisitTypesCard.tsx](../../apps/web/src/pages/doctor/VisitTypesCard.tsx) | 112 | 0 | 1 | 1 | 1 | 6 | 0 |
| [pages/doctorPages.ts](../../apps/web/src/pages/doctorPages.ts) | 10 | 0 | 0 | 0 | 0 | 0 | 0 |
| [pages/patient/PatientBills.tsx](../../apps/web/src/pages/patient/PatientBills.tsx) | 122 | 0 | 2 | 3 | 0 | 0 | 0 |
| [pages/patient/PatientImages.tsx](../../apps/web/src/pages/patient/PatientImages.tsx) | 94 | 0 | 2 | 1 | 0 | 2 | 0 |
| [pages/patient/PatientPages.tsx](../../apps/web/src/pages/patient/PatientPages.tsx) | 742 | 1 | 12 | 9 | 0 | 22 | 0 |
| [pages/portalPages.ts](../../apps/web/src/pages/portalPages.ts) | 13 | 0 | 0 | 0 | 0 | 0 | 0 |
| [pages/printPages.ts](../../apps/web/src/pages/printPages.ts) | 3 | 0 | 0 | 0 | 0 | 0 | 0 |
| [pages/public/BookPage.tsx](../../apps/web/src/pages/public/BookPage.tsx) | 24 | 0 | 0 | 0 | 0 | 0 | 0 |
| [pages/public/LandingPage.tsx](../../apps/web/src/pages/public/LandingPage.tsx) | 232 | 0 | 0 | 10 | 1 | 8 | 0 |
| [pages/public/VerifyPage.tsx](../../apps/web/src/pages/public/VerifyPage.tsx) | 179 | 0 | 1 | 1 | 2 | 4 | 0 |
| [pages/reception/ReceptionPages.tsx](../../apps/web/src/pages/reception/ReceptionPages.tsx) | 758 | 1 | 9 | 18 | 0 | 27 | 0 |
| [pages/SignInPage.tsx](../../apps/web/src/pages/SignInPage.tsx) | 233 | 1 | 0 | 0 | 3 | 11 | 0 |
| [pages/staffPages.ts](../../apps/web/src/pages/staffPages.ts) | 17 | 0 | 0 | 0 | 0 | 0 | 0 |
| [pages/StatusPages.tsx](../../apps/web/src/pages/StatusPages.tsx) | 59 | 0 | 0 | 0 | 0 | 2 | 0 |
| [start.tsx](../../apps/web/src/start.tsx) | 31 | 0 | 0 | 0 | 0 | 0 | 0 |
| [styles/base.css](../../apps/web/src/styles/base.css) | 54 | 0 | 0 | 0 | 0 | 0 | 0 |
| [styles/business.css](../../apps/web/src/styles/business.css) | 122 | 0 | 0 | 0 | 0 | 0 | 17 |
| [styles/components.css](../../apps/web/src/styles/components.css) | 438 | 0 | 0 | 0 | 0 | 0 | 4 |
| [styles/fonts.css](../../apps/web/src/styles/fonts.css) | 17 | 0 | 0 | 0 | 0 | 0 | 0 |
| [styles/imaging.css](../../apps/web/src/styles/imaging.css) | 377 | 0 | 0 | 0 | 0 | 0 | 88 |
| [styles/layout.css](../../apps/web/src/styles/layout.css) | 320 | 0 | 0 | 0 | 0 | 0 | 5 |
| [styles/medicines.css](../../apps/web/src/styles/medicines.css) | 130 | 0 | 0 | 0 | 0 | 0 | 3 |
| [styles/messages.css](../../apps/web/src/styles/messages.css) | 46 | 0 | 0 | 0 | 0 | 0 | 0 |
| [styles/pages.css](../../apps/web/src/styles/pages.css) | 803 | 0 | 0 | 0 | 0 | 0 | 50 |
| [styles/perio.css](../../apps/web/src/styles/perio.css) | 205 | 0 | 0 | 0 | 0 | 0 | 30 |
| [styles/rtl.css](../../apps/web/src/styles/rtl.css) | 43 | 0 | 0 | 0 | 0 | 0 | 0 |
| [styles/scans.css](../../apps/web/src/styles/scans.css) | 151 | 0 | 0 | 0 | 0 | 0 | 0 |
| [styles/section.css](../../apps/web/src/styles/section.css) | 132 | 0 | 0 | 0 | 0 | 0 | 24 |
| [styles/specialty.css](../../apps/web/src/styles/specialty.css) | 154 | 0 | 0 | 0 | 0 | 0 | 3 |
| [styles/tokens.css](../../apps/web/src/styles/tokens.css) | 211 | 0 | 0 | 0 | 0 | 0 | 106 |

## Journey suite

Production build, isolated synthetic stack 1. Results below come from the same continuous run.

| Result | Test | Scenario |
|---|---|---|
| Pass | [01-golden-path.spec.ts](../../apps/web/e2e/01-golden-path.spec.ts) | complete clinic lifecycle across all three roles (10.1s) |
| Pass | [02-privacy-and-roles.spec.ts](../../apps/web/e2e/02-privacy-and-roles.spec.ts) | privacy and role boundaries › shared family email reaches only the staff-verified chart (791ms) |
| Pass | [02-privacy-and-roles.spec.ts](../../apps/web/e2e/02-privacy-and-roles.spec.ts) | privacy and role boundaries › a fresh email login sees no clinical history (829ms) |
| Pass | [02-privacy-and-roles.spec.ts](../../apps/web/e2e/02-privacy-and-roles.spec.ts) | privacy and role boundaries › server enforces role boundaries on every protected API (251ms) |
| Pass | [03-booking-race.spec.ts](../../apps/web/e2e/03-booking-race.spec.ts) | parallel public bookings for one slot confirm exactly once (138ms) |
| Pass | [03-booking-race.spec.ts](../../apps/web/e2e/03-booking-race.spec.ts) | the browser booking recovers from a lost slot by offering alternatives (764ms) |
| Pass | [04-clinical-safety.spec.ts](../../apps/web/e2e/04-clinical-safety.spec.ts) | draft is recovered after leaving, signed records cannot be changed (4.2s) |
| Pass | [05-otp-and-sessions.spec.ts](../../apps/web/e2e/05-otp-and-sessions.spec.ts) | one-time codes and sessions › wrong codes fail generically and too many attempts lock the code (701ms) |
| Pass | [05-otp-and-sessions.spec.ts](../../apps/web/e2e/05-otp-and-sessions.spec.ts) | one-time codes and sessions › unknown and known emails get the same answer (19ms) |
| Pass | [05-otp-and-sessions.spec.ts](../../apps/web/e2e/05-otp-and-sessions.spec.ts) | one-time codes and sessions › staff sign-in errors are generic; sign-out ends access to protected pages (702ms) |
| Pass | [05-otp-and-sessions.spec.ts](../../apps/web/e2e/05-otp-and-sessions.spec.ts) | one-time codes and sessions › a patient session gives no access to staff areas (574ms) |
| Pass | [06-mobile-and-3d.spec.ts](../../apps/web/e2e/06-mobile-and-3d.spec.ts) | odontogram › 3D model renders and rotates; selection works with the tooth selector (2.4s) |
| Pass | [06-mobile-and-3d.spec.ts](../../apps/web/e2e/06-mobile-and-3d.spec.ts) | odontogram › 3D: clicking a surface picks tooth and surface for the entry; arrows move along the arch; roots toggle (2.6s) |
| Pass | [06-mobile-and-3d.spec.ts](../../apps/web/e2e/06-mobile-and-3d.spec.ts) | odontogram › without WebGL the 2D chart is used and keyboard selection works (949ms) |
| Pass | [06-mobile-and-3d.spec.ts](../../apps/web/e2e/06-mobile-and-3d.spec.ts) | mobile 390px › public pages, booking and sign-in fit the screen (629ms) |
| Pass | [06-mobile-and-3d.spec.ts](../../apps/web/e2e/06-mobile-and-3d.spec.ts) | mobile 390px › reception and doctor work through the drawer menu (3.3s) |
| Pass | [06-mobile-and-3d.spec.ts](../../apps/web/e2e/06-mobile-and-3d.spec.ts) | mobile 390px › patient portal fits the screen (1.8s) |
| Pass | [07-reception-operations.spec.ts](../../apps/web/e2e/07-reception-operations.spec.ts) | walk-in registration, booking, reschedule, cancel and follow-ups (7.7s) |
| Pass | [08-ai-and-primary-teeth.spec.ts](../../apps/web/e2e/08-ai-and-primary-teeth.spec.ts) | AI clinical scribe: conversation + record → SOAP draft with the real local model, edit, approve and save (11.5s) |
| Pass | [08-ai-and-primary-teeth.spec.ts](../../apps/web/e2e/08-ai-and-primary-teeth.spec.ts) | primary (child) dentition: 20 FDI teeth, finding saved on tooth 84 (4.3s) |
| Pass | [09-foundation.spec.ts](../../apps/web/e2e/09-foundation.spec.ts) | staff account lifecycle: temporary password, recovery and deactivation (3.6s) |
| Pass | [09-foundation.spec.ts](../../apps/web/e2e/09-foundation.spec.ts) | emergency access is explicit, reasoned and visible to the clinical lead (1.2s) |
| Pass | [09-foundation.spec.ts](../../apps/web/e2e/09-foundation.spec.ts) | reception corrects a misspelt name with a documented reason (1.2s) |
| Pass | [10-terminology-and-safety.spec.ts](../../apps/web/e2e/10-terminology-and-safety.spec.ts) | terminology edits reach the visit, and high safety alerts need a documented reason to sign (4.1s) |
| Pass | [11-examination-and-soap.spec.ts](../../apps/web/e2e/11-examination-and-soap.spec.ts) | structured examination with a blood-pressure check, shown as a SOAP note and frozen at signing (3.9s) |
| Pass | [12-visit-templates.spec.ts](../../apps/web/e2e/12-visit-templates.spec.ts) | a clinic template pre-fills the visit without overwriting, the visit is saved as a personal template, and personal templates stay private (4.8s) |
| Pass | [13-treatment-plans.spec.ts](../../apps/web/e2e/13-treatment-plans.spec.ts) | a phased plan with two options is presented, signed by the patient on screen and carried out in a visit (4.4s) |
| Pass | [14-printing-and-verification.spec.ts](../../apps/web/e2e/14-printing-and-verification.spec.ts) | a signed visit prints a QR-verifiable prescription and summary; an amendment marks the old printout as changed (5.7s) |
| Pass | [15-dental-chart.spec.ts](../../apps/web/e2e/15-dental-chart.spec.ts) | several conditions per tooth, replayed in the next visit and compared over time (8.0s) |
| Pass | [16-periodontal-chart.spec.ts](../../apps/web/e2e/16-periodontal-chart.spec.ts) | perio chart: keyboard entry, frozen at signing, compared in the next visit, listed in the record (12.7s) |
| Pass | [16-periodontal-chart.spec.ts](../../apps/web/e2e/16-periodontal-chart.spec.ts) | seeded demo: Maya’s November chart shows deeper readings with unchanged attachment, on a phone too (1.7s) |
| Pass | [17-section-education.spec.ts](../../apps/web/e2e/17-section-education.spec.ts) | inside the tooth: section from the chart and this visit’s perio readings, 3D cut-away, explained to the patient (6.0s) |
| Pass | [18-scans.spec.ts](../../apps/web/e2e/18-scans.spec.ts) | seeded scans: open in 3D, measure, cut with a profile, compare two visits as a change map (2.3s) |
| Pass | [18-scans.spec.ts](../../apps/web/e2e/18-scans.spec.ts) | upload an STL (bad files refused), open it, remove it with a reason (2.7s) |
| Pass | [18-scans.spec.ts](../../apps/web/e2e/18-scans.spec.ts) | scan viewer fits a phone; without WebGL the file can still be downloaded (2.5s) |
| Pass | [19-imaging.spec.ts](../../apps/web/e2e/19-imaging.spec.ts) | seeded radiographs: listed and in the timeline; the viewer draws, adjusts contrast, inverts, zooms, rotates and moves on (2.3s) |
| Pass | [19-imaging.spec.ts](../../apps/web/e2e/19-imaging.spec.ts) | add a photo and a DICOM naming someone else to a new patient; duplicates refused; correct; remove with a reason (3.3s) |
| Pass | [19-imaging.spec.ts](../../apps/web/e2e/19-imaging.spec.ts) | the viewer fits a phone (1.1s) |
| Pass | [20-measure.spec.ts](../../apps/web/e2e/20-measure.spec.ts) | WebGL2 draws the radiograph; the Canvas 2D fallback gives the same pixels; gamma and sharpening change it (2.9s) |
| Pass | [20-measure.spec.ts](../../apps/web/e2e/20-measure.spec.ts) | measure: calibrate, length, bone level and a note; drag a point; save versions; reload; merge a crossing save (6.1s) |
| Pass | [20-measure.spec.ts](../../apps/web/e2e/20-measure.spec.ts) | the measure tools fit a phone (1.2s) |
| Pass | [21-compare.spec.ts](../../apps/web/e2e/21-compare.spec.ts) | full-mouth mount places the seeded films; landmarks recover the true alignment; the difference shrinks to the real change (4.1s) |
| Pass | [21-compare.spec.ts](../../apps/web/e2e/21-compare.spec.ts) | overlay, swipe by keyboard, the viewer Compare button and a tooth on the chart lead to the same comparison (2.0s) |
| Pass | [21-compare.spec.ts](../../apps/web/e2e/21-compare.spec.ts) | the comparison fits a phone (1.3s) |
| Pass | [22-share.spec.ts](../../apps/web/e2e/22-share.spec.ts) | a shared comparison reaches the patient portal, is seen as opened and disappears when withdrawn (6.1s) |
| Pass | [23-voice.spec.ts](../../apps/web/e2e/23-voice.spec.ts) | charting by voice › dentist dictates, previews, confirms and the entries are stored (32.7s) |
| Pass | [23-voice.spec.ts](../../apps/web/e2e/23-voice.spec.ts) | a recorded conversation › consent → recording → corrected text → SOAP draft → approval, and neither audio nor words are kept (42.1s) |
| Pass | [24-ask-record.spec.ts](../../apps/web/e2e/24-ask-record.spec.ts) | doctor asks the record, gets sourced answers, and opens the sources (9.3s) |
| Pass | [25-explain.spec.ts](../../apps/web/e2e/25-explain.spec.ts) | doctor explains a finding and a plan in English and Arabic, and the patient reads them in the portal (6.7s) |
| Pass | [26-scheduling-and-reception.spec.ts](../../apps/web/e2e/26-scheduling-and-reception.spec.ts) | booking → confirmation → check-in → waiting → doctor → visit → completed → next visit booked (8.2s) |
| Pass | [26-scheduling-and-reception.spec.ts](../../apps/web/e2e/26-scheduling-and-reception.spec.ts) | late arrival, no-show, mistakes and the order of the waiting room (4.1s) |
| Pass | [26-scheduling-and-reception.spec.ts](../../apps/web/e2e/26-scheduling-and-reception.spec.ts) | time off blocks booking, Reception moves the affected patient to another doctor (3.6s) |
| Pass | [26-scheduling-and-reception.spec.ts](../../apps/web/e2e/26-scheduling-and-reception.spec.ts) | waiting list: a cancelled time goes to the patient who wants to come earlier (1.3s) |
| Pass | [26-scheduling-and-reception.spec.ts](../../apps/web/e2e/26-scheduling-and-reception.spec.ts) | the doctor reads the week, the lead sets visit lengths, and long visits block their whole time (2.4s) |
| Pass | [26-scheduling-and-reception.spec.ts](../../apps/web/e2e/26-scheduling-and-reception.spec.ts) | two receptionists: the second one is told, and the screen shows the truth (2.2s) |
| Pass | [26-scheduling-and-reception.spec.ts](../../apps/web/e2e/26-scheduling-and-reception.spec.ts) | reception and schedule screens fit a phone (3.9s) |
| Pass | [27-specialties.spec.ts](../../apps/web/e2e/27-specialties.spec.ts) | endodontics: diagnosis, canals, root filling and follow-up over three visits (13.4s) |
| Pass | [27-specialties.spec.ts](../../apps/web/e2e/27-specialties.spec.ts) | implants: the plan, a traceable implant and its stability over time, next to the X-ray (10.8s) |
| Pass | [27-specialties.spec.ts](../../apps/web/e2e/27-specialties.spec.ts) | orthodontics: braces only after the plan was accepted, measurements compared, usable on a phone (6.8s) |
| Pass | [27-specialties.spec.ts](../../apps/web/e2e/27-specialties.spec.ts) | prosthodontics: a bridge from planning through the laboratory to fitting, overdue work in the follow-ups (7.6s) |
| Pass | [27-specialties.spec.ts](../../apps/web/e2e/27-specialties.spec.ts) | periodontics: the dentist stages the disease beside today’s figures, and the gum chart prints with a code (7.3s) |
| Pass | [27-specialties.spec.ts](../../apps/web/e2e/27-specialties.spec.ts) | paediatric care: primary teeth, the guardian’s agreement and the treated teeth on the chart (4.4s) |
| Pass | [27-specialties.spec.ts](../../apps/web/e2e/27-specialties.spec.ts) | oral surgery: consent, the four safety checks, the removed tooth and healing; a biopsy waits for its result (8.3s) |
| Pass | [27-specialties.spec.ts](../../apps/web/e2e/27-specialties.spec.ts) | shared care, access, changes before signing and a lost connection (13.3s) |
| Pass | [28-practice-management.spec.ts](../../apps/web/e2e/28-practice-management.spec.ts) | reception bills a signed visit, takes a payment and prints the receipt; the manager gives back, corrects and cancels (7.0s) |
| Pass | [28-practice-management.spec.ts](../../apps/web/e2e/28-practice-management.spec.ts) | the manager’s workspace: overview, expenses and reports, but no patient records (2.2s) |
| Pass | [28-practice-management.spec.ts](../../apps/web/e2e/28-practice-management.spec.ts) | the manager takes away a permission and it applies at once (2.0s) |
| Pass | [28-practice-management.spec.ts](../../apps/web/e2e/28-practice-management.spec.ts) | billing and manager screens fit a phone (2.0s) |
| Pass | [29-language-and-accessibility.spec.ts](../../apps/web/e2e/29-language-and-accessibility.spec.ts) | public website (4.3s) |
| **Fail** | [29-language-and-accessibility.spec.ts](../../apps/web/e2e/29-language-and-accessibility.spec.ts) | doctor workspace and patient record (20.9s) |
| Pass | [29-language-and-accessibility.spec.ts](../../apps/web/e2e/29-language-and-accessibility.spec.ts) | reception desk (10.7s) |
| Pass | [29-language-and-accessibility.spec.ts](../../apps/web/e2e/29-language-and-accessibility.spec.ts) | practice management (10.8s) |
| Pass | [29-language-and-accessibility.spec.ts](../../apps/web/e2e/29-language-and-accessibility.spec.ts) | patient portal (6.9s) |
| Pass | [29-language-and-accessibility.spec.ts](../../apps/web/e2e/29-language-and-accessibility.spec.ts) | dark theme: every role, the same WCAG checks (9.7s) |
| Pass | [29-language-and-accessibility.spec.ts](../../apps/web/e2e/29-language-and-accessibility.spec.ts) | the language switch: Arabic stays after reload and sign-in, the arrow keys follow the reading direction (1.5s) |
| Pass | [29-language-and-accessibility.spec.ts](../../apps/web/e2e/29-language-and-accessibility.spec.ts) | Find: patient, invoice, page and action with the keyboard, within the permissions of each role (2.6s) |
| Pass | [30-before-and-after-the-visit.spec.ts](../../apps/web/e2e/30-before-and-after-the-visit.spec.ts) | portal access → forms and consent at home → the dentist reviews them into the record → messages → export (9.9s) |
| Pass | [30-before-and-after-the-visit.spec.ts](../../apps/web/e2e/30-before-and-after-the-visit.spec.ts) | chairs: two patients never share one, a booking can move to a free chair, and visit types change what can be booked (3.2s) |
| Pass | [30-before-and-after-the-visit.spec.ts](../../apps/web/e2e/30-before-and-after-the-visit.spec.ts) | two-step sign-in: set up, sign in with the app, a code works once, a recovery code, and reset by the clinical lead (5.2s) |
| Pass | [31-medicines-and-alerts.spec.ts](../../apps/web/e2e/31-medicines-and-alerts.spec.ts) | a doctor checks a combination by brand names, reads the words of the label and looks a medicine up (1.7s) |
| Pass | [31-medicines-and-alerts.spec.ts](../../apps/web/e2e/31-medicines-and-alerts.spec.ts) | while prescribing: the warning comes before the medicine is added, the bell shows it, and signing asks for a reason (4.1s) |
| Pass | [31-medicines-and-alerts.spec.ts](../../apps/web/e2e/31-medicines-and-alerts.spec.ts) | reception has no drug reference; the home page carries the choice into the booking (801ms) |
