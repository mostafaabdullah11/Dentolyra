# Phase 3 — Visualization: approaches and decision

Status: design note written before implementation (2026-12-12); approved by the owner. Updated as work lands.

## Progress
| Slice | Scope | Status |
|---|---|---|
| 3a | Unified chart model (conditions × surfaces × status, replay over signed visits), 2D anatomical chart with surfaces, permanent / primary / mixed dentition, chart editor in the visit, open planned work, chart over time with visit-to-visit comparison and playback | **Done** (see `IMPLEMENTATION_STATUS.md`) |
| 3b | Procedural anatomy v2 in 3D (lofted crowns, roots, gingiva, jaws), conditions on 3D surfaces, primary and mixed dentition in 3D, fullscreen and touch, measured frame rate and load time | Next |
| 3c | Six-site periodontal chart and exam comparison | Planned |
| 3d | Cross-section and patient-education mode | Planned |
| 3e | STL / PLY / OBJ viewer for the clinic's own scans | Planned |

### 3a decisions taken while building
- **Replay, not a stored "current chart".** A tooth's state on any date is computed from the entries of signed visits in signing order, so the chart can never disagree with the signed record, and "the chart after visit N" is the same function applied to fewer events. The rules (a crown removes caries and fillings, a filling subtracts its surfaces from caries, an extraction or "missing" clears the tooth, planned work is fulfilled by the same condition done later, …) are written twice, in C# and TypeScript, and both are tested against one golden fixture (`tests/fixtures/chart-replay.json`) so they cannot drift.
- **Legacy rows are classified, not rewritten.** Earlier free-text tooth findings were mapped once to a condition by the migration (exact matches of the five old list labels; everything else becomes "Other" with the text kept); the original `Finding` text stays untouched, so signed visits read exactly as before.
- **Two figures, one source.** The 2D tooth figure (crown/root profile per tooth type plus a five-surface diagram) and the 3D model both draw from `ChartState`.

## Goal
Charting that a dentist trusts and a patient understands: anatomically credible permanent, primary and mixed dentition with gums and jaws; interactive surfaces with several conditions per tooth; existing / planned / completed states with history over time; 2D and 3D always in sync; six-site periodontal chart with comparison; cross-sections and explanations for patients; viewing of the clinic's own STL / PLY / OBJ scans; fullscreen and touch.

## Asset research (legal status)
| Source | What | Licence | Usable? |
|---|---|---|---|
| Teeth3DS / Teeth3DS+ (MICCAI 3DTeethSeg) | 1,800 intra-oral scans, segmented | "Other" (custom terms) | No redistribution in the app; research reference only |
| TeethAlign3D | STL crowns + full teeth | Non-commercial, restricted | No |
| STS-3D-Tooth | CBCT volumes (NIfTI), FDI labels | CC-BY-4.0 | Not meshes; possible future research input, not shipped |
| NIH 3D tooth entries, marketplace models | STL | Unverified / royalty-free marketplace terms | No (cannot verify redistribution) |
| three.js loaders (STLLoader, PLYLoader, OBJLoader), clipping planes | Code | MIT | Yes |

No full-dentition mesh set with a clearly redistributable licence was found. Shipping third-party scan meshes would also embed real people's anatomy in the product.

## Approaches considered
1. **Ship downloaded meshes** (per-tooth STL/OBJ). Highest realism immediately, but no clean licence was found, surfaces are not segmented (no mesial/distal/occlusal regions to click), and primary teeth are rarely available. Rejected.
2. **Parametric procedural anatomy (own code).** Each tooth type is generated from a small set of measured parameters (crown width/depth/height, cervical constriction, cusp pattern, root count/length/curvature), with surfaces generated as labelled regions. Legally clean, light (no downloads), scales to primary and mixed dentition by parameter sets, and the surface regions map 1:1 to the charting model. Realism depends on the quality of the generator. **Chosen.**
3. **Hybrid: procedural default + clinic-provided scans.** The procedural model is the chart; the clinic's own intra-oral scans (STL/PLY/OBJ, uploaded per patient) are shown in a separate viewer with measurements and cross-sections. Adopted as the scan-viewing part of option 2.
4. **Pure 2D SVG odontogram.** Fast and accessible but cannot meet the 3D, cross-section or education goals. Kept as the accessible, printable twin of the 3D view (already exists), not the only view.

## Decision
- **One unified dental data model** shared by charting, planning, imaging, specialties, AI and education: per tooth → state (present, missing, unerupted, implant…), per surface (M, O/I, D, B/F, L/P, cervical) → conditions, each with a lifecycle `existing | planned | completed` and a dated history event (who, when, which visit). Signed visits write history events; the chart for any date is a replay of events up to that date (time comparison).
- **Procedural anatomy v2:** crowns built from lofted cross-sections (not ellipsoids) with cervical constriction and cusp/ridge patterns per type; roots with taper and curvature per type and arch; gingiva following the CEJ line; alveolar bone silhouettes; primary-tooth parameter sets (A–E) and mixed dentition layout.
- **Surfaces as geometry groups,** so a click resolves to tooth + surface, and conditions render on the exact surface (caries, fillings, fractures), with whole-tooth restorations (crown, bridge pontic/abutment, implant, RCT obturation visible in cross-section).
- **2D and 3D render from the same model**; selection and edits are shared state.
- **Perio chart:** six sites per tooth (probing depth, recession, bleeding, suppuration, mobility, furcation), stored per examination, with side-by-side comparison of two dates.
- **Cross-section** with a clipping plane plus stencil capping (MIT three.js technique); **education mode** with plain-language explanations per condition and step-by-step procedure animations.
- **Scan viewer** for the clinic's own STL/PLY/OBJ files: orbit/zoom/pan, fullscreen, touch, measurements, cross-section; files stay on the clinic's server.
- **Evidence:** frame-rate and load-time measurements from automated runs (not screenshots alone), recorded in `TEST_REPORT.md`.

## Sources
- Teeth3DS+ benchmark: https://arxiv.org/html/2210.06094v3 · OSF record: https://osf.io/xctdy
- TeethAlign3D: https://californiachen.github.io/datasets/TeethAlign3D
- STS-3D-Tooth: https://huggingface.co/datasets/MedOtter/STS-3D-Tooth
- three.js clipping/capping discussion: https://discourse.threejs.org/t/clipping-plane-stencil-capping/74018
