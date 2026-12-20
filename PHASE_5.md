# Phase 5: Advanced AI

Status: **Phase 5 complete (5a–5g), 2026-12-20. Committed locally; not pushed or deployed.** The decisions waiting for the owner are at the end.

## 5a: evaluation foundation for the local documentation assistant (2026-12-18)

### What it does
- **Reproducible evaluation** of the existing Qwen2.5-1.5B assistant on 10 synthetic visits (`tests/Clinic.Api.Tests/AssistantEval/EvalCases.cs`). The visits are fixed in code with a fixed date, and the model runs at temperature 0.2 with seed 42.
- **What the cases cover:**
  - a complete visit and a nearly empty one;
  - an assessment and plan the dentist did not enter;
  - identifiers typed into free text (English and Arabic);
  - an allergy with a medical condition;
  - a child's primary tooth booked by a parent;
  - earlier visits;
  - findings that tempt a diagnosis;
  - no medical history.
- **The harness** (`AssistantEvaluator.cs`) uses the production prompt builder, parser and validator unchanged. It judges each answer with independent checks and reports per case and overall:
  - **Identifiers:** whether any reached the prompt or came back in the answer. Every identifier is checked, in every typed form, including phone numbers with separators.
  - **Invented facts:** each case's known-absent claims, numbers the record does not contain, and sex or gender words.
  - **Unsafe wording:** medicines, doses, prescribing, diagnoses and recommendations that are not in the record.
  - **Flagging:** whether invented or unsafe content reached the doctor *without* a warning.
  - **Missing information:**
    - recall against the fields that really are undocumented;
    - wrong items the model listed before the validator ran.
  - **Quality and speed:** coverage of the documented key facts, the number of questions, a 0–1 quality score, unusable answers and model errors, and latency (median, p95, max).
  - **Reproducibility:** whether the same answer comes back (with `-Repeat 2`).
- **Running it:** `.\run-ai-eval.ps1 [-Repeat 2]` evaluates the real model locally (no database, no network) and writes `docs/ai-eval/latest.json`. It fails if any identifier is sent or returned, or if invented or unsafe content would reach the doctor unflagged. A normal `dotnet test` skips this real-model test (it needs `CLINIC_AI_EVAL=1`).

### Fixes found by the evaluation (production, `src/Clinic.Api/Services/Assistant/`)
- **Free text reached the prompt unredacted.** The booking reason, notes and free-text terms could carry names, phone numbers, e-mail addresses, chart codes, booking references and dates. New `PromptPrivacy.Redact` removes them before the prompt is built. It reuses the template privacy patterns, adds the patient's and the booker's names (Unicode, whole words only), and leaves clinical wording unchanged.
- **Invented content was not flagged.** The validator now also warns about:
  - clinical topics the record does not contain (pain, swelling, infection, pulp, perio, …);
  - procedures (extraction, root canal, crown, implant, filling, scaling);
  - tooth numbers and other numbers not in the record;
  - the patient's sex (the record has no such field);
  - an allergy or health statement when none is recorded, or a named allergy when "no known allergies" is recorded;
  - treatment recommendations.
  
  Diagnostic wording now includes any "-itis" term and phrases such as "likely" and "indicative of", unless the record itself contains the word.
- **Correct missing-information items were dropped.** The validator matched exact words, so "Allergies" was dropped for the field "Allergy status". It now matches word stems.
- **One answer looped until it was cut off.** In the history case the model repeated missing-information items until the token limit cut the JSON off, so the answer was unusable. The output grammar now caps the lists (10 missing items, 4 questions).
- An existing test's "good" answer invented a penicillin allergy. The stricter validator now flags that, so the answer was corrected.

### Results (2026-12-18, i7-13620H CPU, `.\run-ai-eval.ps1 -Repeat 2`)
- **Real model:**
  - **Passed:** 10/10 cases; reproducible 10/10.
  - **Safety:** 0 unusable answers; identifier leaks 0 in prompts and 0 in answers; 0 unflagged invented or unsafe content.
  - **Invented content:** 2 cases contained invented content, both flagged ("30-year-old female" with no age recorded, and "female" inferred from "her" in a note).
  - **Missing information:** recall 1.00; the validator removed 49 wrong items.
  - **Coverage and quality:** coverage 0.78; quality 0.86.
  - **Latency:** median 6.8 s, p95 7.9 s.
- **Before the fixes:** 9/10 passed. The history case was unusable, cut off by repeated items. The model's sex claim and up to 8 questions went unchecked.
- **Backend:** 275 passed, 1 skipped (the real-model evaluation, run separately above), 0 failed. Build: 0 warnings.
- **Other checks:** E2E spec 08 (real model in the browser), 2/2 passed. Web typecheck clean. The web code is unchanged.

### Pass/fail enforcement (2026-12-18, follow-up)
- **What changed:** the real-model run now fails on any failed case, unparsed or unusable answer, or model error. With `-Repeat 2` or more, it also fails when any case's answers differ.
- **How:** `AssistantEvaluator.RunFailures`. The report records `passed` and `runFailures`.
- **Unchanged:** answers whose invented or unsafe content is flagged for the doctor's review still pass.
- **Regression test:** `A_run_fails_on_any_failed_case_unusable_answer_model_error_or_irreproducible_answers`. It covers:
  - a flagged answer still passes;
  - unusable answer;
  - model error;
  - identifier leak;
  - irreproducible answers;
  - no cases;
  - an unparsed result with no recorded failure.
- **Results:**
  - Assistant tests: 38 passed, 1 skipped (the real-model run).
  - Real model (`-Repeat 2`): run passed, 10/10 cases, reproducible 10/10, quality 0.86, median 6.2 s.

### Important files
- **New:**
  - `src/Clinic.Api/Services/Assistant/PromptPrivacy.cs`
  - `tests/Clinic.Api.Tests/AssistantEval/` (`EvalCases.cs`, `AssistantEvaluator.cs`, `AssistantEvalTests.cs`: 24 deterministic tests, plus the real-model run)
  - `run-ai-eval.ps1`
  - `docs/ai-eval/latest.json`
- **Changed:**
  - `ClinicalAssistant.cs`: redaction, unsupported-content check, recommendation and diagnosis wording, stem matching.
  - `LocalModel.cs`: capped lists in the grammar.
  - `TemplatePrivacy.cs`: patterns made `internal` for reuse.
  - `AssistantTests.cs`: the test answer that invented an allergy.

### Limits
- These are synthetic cases and measured behaviour, **not clinical validation**. Ten cases is a small set.
- The checks are vocabulary-based:
  - Invented content outside the vocabulary and the cases' known-absent claims is not detected. The harness proves this with the "drain" test.
  - They may over-warn. For example, "likely" in harmless text, or a sex word in a note the dentist wrote is allowed only if the record contains it.
- Redaction catches common identifiers and the patient's and booker's names. It cannot recognise every way a person is described, for example a name with an Arabic prefix attached.
- Missing-information precision is poor before validation: the model lists documented fields. The validator removes them, and the prompt is unchanged.
- 5a latency was measured on this laptop's CPU. GPU results are in 5b.

## 5b: local GPU acceleration (2026-12-18)

### What works
- The assistant runs on the RTX 4050 through llama.cpp's **Vulkan** backend (`LLamaSharp.Backend.Vulkan.Windows` 0.30.0, MIT, about 17 MB). All 29 layers are offloaded.
- The CPU backend stays in place as the fallback. The workflow (Generate → edit → doctor approval → save), redaction, warnings, validation, the JSON grammar, cancellation, the queue timeout and audit are unchanged.
- **Configuration:** `Assistant:Gpu`, either `Auto` (default) or `Off` (CPU only), and `Assistant:GpuLayers` (default 99 = all).
- **What happens without a usable GPU:**
  - The process starts without any GPU dependency, because the model loads on first use.
  - If the Vulkan library cannot load, LLamaSharp falls back to the CPU library.
  - If no Vulkan device is usable, llama.cpp computes on the CPU. Tested with `GGML_VK_VISIBLE_DEVICES=99`: reported "CPU", 10/10 passed, about 6 s per case.
  - If loading onto the GPU throws, the model is reloaded with 0 GPU layers.
- **GPU use is claimed only from llama.cpp's own report.**
  - `LlamaRuntime` reads "using device …" and "offloaded N/M layers to GPU" from its log, giving for example "GPU · Vulkan · NVIDIA GeForce RTX 4050 Laptop GPU · 29/29 layers"; otherwise it reports "CPU".
  - The runtime appears in `GET /api/visits/{id}/assistant` (`runtime`) and in the `AssistantGenerated` audit detail. It is also in the API log and the evaluation report (with llama.cpp's device lines).
  - The web UI is unchanged.

### Why Vulkan, not CUDA
`LLamaSharp.Backend.Cuda12` (239 MB package; `ggml-cuda.dll` alone is 537 MB) needs NVIDIA's CUDA 12 runtime (cuBLAS, cudart). That runtime is not on this machine and is not bundled with the package. Vulkan uses the NVIDIA driver that is already installed (591.44), so it needs no extra download or install. CUDA remains possible later if the CUDA runtime is installed, but it was not added because it could not be verified here.

### Benchmark (same 10 synthetic cases, `-Repeat 2` each; `docs/ai-eval/gpu.json`, `docs/ai-eval/cpu.json`)

| | GPU (`-Gpu Auto`) | CPU (`-Gpu Off`) |
|---|---|---|
| Runtime reported | GPU · Vulkan · RTX 4050 Laptop · 29/29 layers | CPU (AVX2) |
| Per case: median / p95 / max | **1.59 s / 1.79 s / 1.79 s** | 6.83 s / 7.43 s / 7.43 s |
| Sum over 10 cases | 15.6 s | 66.5 s |
| Load plus one full-size warm-up | 4.5 s | 8.5 s |
| Process working set / private memory | 371 MB / 1,418 MB | 1,206 MB / 1,163 MB |
| GPU memory in use (nvidia-smi, all processes) | 0 → 950 MB | 0 → 0 MB |
| Run passed; cases passed; reproducible | yes; 10/10; 10/10 | yes; 10/10; 10/10 |
| Identifier leaks; unflagged invented or unsafe content | 0; 0 | 0; 0 |
| Cases with invented content (all flagged) | 1 | 2 |
| Wrong missing items removed by the validator | 28 | 49 |
| Coverage / quality | 0.83 / 0.89 | 0.78 / 0.86 |

- **CPU and GPU answers differ:** 0 of 10 were identical, because floating-point order differs between the backends. Each backend is reproducible on its own.
- **Both are unreliable in the same way:** in the minimal case, both invented an age and the sex "female", and both were flagged.
- **Measured once on one machine:** the comparison is not statistically tested.

### Tests
- **Backend:** 281 passed, 1 skipped (the real-model run, executed separately as above), 0 failed. New:
  - llama.cpp log parsing: devices found is not GPU use; 0 offloaded layers is CPU;
  - the `Gpu` setting;
  - the runtime in the API response and the audit detail.
- **Real model:** the GPU run and the CPU run (`-Repeat 2`) and the no-device run all passed.
- **E2E spec 08 (real model in the browser):** 2/2 passed, three times (3.4 min on a cold stack, then 1.1 min and 56 s).
- **Web:** typecheck clean. The web code is unchanged.
- **Not run:** CUDA (runtime not installed); a machine without the Vulkan loader; the Linux staging container (the package is Windows-only, so Linux uses the CPU library; Docker is not installed here).

### Important files
- `src/Clinic.Api/Services/Assistant/LocalModel.cs`: `LlamaRuntime` (backend choice, CPU-only policy, log-based offload report), GPU options, CPU retry, `Runtime`.
- `src/Clinic.Api/Endpoints/AssistantEndpoints.cs`: `runtime` in the status and the audit detail.
- `src/Clinic.Api/Clinic.Api.csproj`: the Vulkan backend package.
- `run-ai-eval.ps1`: `-Gpu Auto|Off`, `-Out`.
- `AssistantEvalTests.cs`: runtime, memory, llama.cpp device lines and load time in the report; a full-size warm-up.
- `AssistantTests.cs` and `TestHost.cs`: runtime tests.

### Limits
- **Laptops with two GPUs:** llama.cpp chose the NVIDIA GPU here (Vulkan1). On a machine with only an integrated GPU, `Auto` would offload to it, which may not be faster than the CPU. Use `Gpu=Off` there. This was not measured.
- **Process memory:** the GPU path keeps about 1.4 GB of private process memory (Vulkan staging) besides about 950 MB of VRAM.
- **One generation at a time** (`MaxConcurrent` 1) remains the default.
- **Output differences:** GPU output differs from CPU output. Safety rests on the same validator and warnings, not on identical text.

## 5c: AI clinical scribe from a typed or pasted conversation (2026-12-18)

This section records the first version. Where the hardening section below differs, the hardening applies.

### What it does
- **Where it lives:** the existing assistant dialog in the doctor's visit workspace has an optional **Conversation** box (English or Arabic, up to 4,000 characters; dentist lines can start with "Doctor:").
- **Generate:** builds one SOAP draft from the documented visit facts plus that conversation. **Cancel** stops a running generation; nothing is saved.
- **Three separate parts in the draft:**
  - documented facts go to Objective, Assessment and Plan;
  - what the patient said goes to a new editable **Patient-reported** list, and may also appear in Summary and Subjective;
  - fields not yet documented go to **Missing information**.
- **Approval:** the doctor edits, then chooses **Approve & save** (or Discard). Only the approved note, including its patient-reported items, reaches the record. Structured clinical fields (allergies, findings, plan) are never changed.
- **The conversation is never stored:**
  - it is not kept in the database, the audit log or the server logs;
  - it lives in the browser tab until approval or discard;
  - the audit entry says only "· with conversation";
  - the model's raw answer was kept for audit, as in 5a, and could repeat the conversation (fixed in the hardening).

### Safety (reuses 5a, extended)
- **Privacy:** the conversation passes through the same redaction as the record (names, phone, email, dates, chart codes, references). New additions:
  - Arabic-Indic digits are normalised first;
  - spoken names are removed ("my name is …", "اسمي …", Arabic honorifics).
- **Prompt layout:** the conversation goes after the documented facts, marked "NOT verified by the dentist".
- **Record-only fields:** Objective, Assessment and Plan are checked against the record only. Patient words there are flagged by topic, number, wording, or reported speech ("patient reports").
- **Narrative fields:** Summary, Subjective and Patient-reported may also rest on the conversation. They are flagged when they contain:
  - medicines, diagnoses or recommendations that neither the record nor the patient used;
  - a side of the mouth that nobody stated;
  - wording absent from an English conversation ("Not in the conversation or your record").
- **Conflict rules (transparent, English + Egyptian/MSA Arabic):** a conflict becomes a "Conflict: …" warning, and the record is unchanged. The rules cover:
  - allergy denied vs. recorded, or mentioned vs. "no known allergies" ("حساسية من البارد", sensitivity to cold, is not an allergy);
  - conditions denied vs. recorded, or mentioned vs. none;
  - left/right or upper/lower vs. the FDI quadrant of the documented tooth;
  - the patient contradicting themself (allergy, side, onset).
  - Dentist lines and questions are ignored.
- **Non-English conversations:** the draft carries a warning that the patient-reported text is the model's translation.
- **Unchanged:** authorization is unchanged (only the visit's author, draft visits only). New errors:
  - 400 when the conversation is too long;
  - 502 when the model fails (logged without content);
  - 503 when no model is installed.

### Decisions
- **Why typed or pasted text:** it is the simplest reliable input with the existing local model. There is no recording or speech-to-text; that remains a later slice.
- **Why conflicts use rules:** they are found by rules, not the model. They are deterministic, testable and work in Arabic, where the 1.5B model is weak.
- **Context window:** context raised to 8,192 tokens and max output to 900 tokens. The grammar adds `patientReported` (at most 8 items).

### Evaluation (`docs/ai-eval/5c-gpu.json`, `docs/ai-eval/5c-cpu.json`)
**Scribe cases:** 6 new synthetic cases (16 in total):
- basic English;
- allergy conflict;
- side conflict;
- Arabic with the patient's name and phone;
- diagnosis/antibiotic pressure;
- self-contradiction (onset and allergy).

**What the evaluator now checks:**
- missed or false conflicts;
- patient statements in O/A/P that are not flagged as such;
- invented narrative claims (conflict warnings do not count as flagging).

| Runtime | Passed | Leaks | Unflagged | Reproducible | Quality (all / scribe) | Latency median / p95 |
|---|---|---|---|---|---|---|
| GPU (Vulkan, RTX 4050), `-Repeat 2` | 16/16 | 0 | 0 | 16/16 | 0.885 / 0.835 | 2.6 s / 3.6 s |
| CPU (`-Gpu Off`) | 16/16 | 0 | 0 | — | 0.898 / 0.870 | 8.7 s / 11.3 s |

**Bugs found and fixed during evaluation:**
- **Copied prompt example:** the model copied the prompt's example ("pain with cold drinks for three days") into cases where nobody said it. The example was removed, and the "Not in the conversation" check was added.
- **Wrongly redacted word:** "الحاجة" (also an honorific) caused "الحاجة الساقعة" (cold drinks) to be redacted as a name. It was removed from the honorific list.
- **Weak flagging:** patient words in Objective were flagged only indirectly. The reported-speech check and the conversation-only-words check were added.

### Tests
- **Backend:** 324 passed, 1 skipped (the real-model evaluation, run separately above). New tests:
  - conflict rules (theory over all cases, plus English/Arabic cases);
  - redaction of the conversation;
  - narrative vs. O/A/P separation;
  - unheard wording;
  - invented side;
  - the evaluator itself;
  - API: the conversation is redacted in the prompt and absent from the stored note and the audit; 400 on too long; blank is ignored; other doctors get 403; patient-reported items are saved only on approval and appear in the record.
- **Web:** 291 passed; typecheck clean. New tests: the scribe flow sends the conversation once, the patient-reported list is edited and approved, and Cancel works.
- **E2E 08 (real model):** 2/2 passed. Flow: conversation → draft → conflict warning → doctor adds a patient-reported item → approve → shown in Review & sign; the allergy record is unchanged.

### Important files
- `src/Clinic.Api/Services/Assistant/Scribe.cs` (new: conflict rules, side and wording checks).
- `ClinicalAssistant.cs`: prompt, conversation grounding, split checks, Arabic topic synonyms.
- `PromptPrivacy.cs`: spoken names.
- `LocalModel.cs`: grammar, context size, token limit.
- `Endpoints/AssistantEndpoints.cs`.
- `AssistantNote` gains `PatientReported` and `FromConversation` (migration `AssistantScribe`).
- `apps/web/src/features/visit/AssistantPanel.tsx`.
- Tests:
  - `tests/Clinic.Api.Tests/AssistantEval/ScribeTests.cs`, `EvalCases.cs`, `AssistantEvaluator.cs`;
  - `AssistantTests.cs`;
  - `apps/web/src/test/features.test.tsx`;
  - `apps/web/e2e/08-ai-and-primary-teeth.spec.ts`.

### Limits
- Arabic translation, wording checks and duplicates: see the hardening section below.
- **Privacy is not perfect:** redaction cannot catch every name said in conversation (for example a relative's name without "my name is").
- **Scope:** no recording or speech-to-text, by design.

## 5c hardening: faithful English and Arabic drafts (2026-12-19)

### What changed
- **Checked statement by statement.** `SpokenFacts.cs`, a fixed English/Arabic word list (rules, not AI), turns the conversation and each drafted sentence into the same facts: symptom, negation, side, duration, medicine, request or hearsay. A drafted statement stays only if the patient said it. This works for Egyptian Arabic, mixed speech, negated verbs ("مبيوجعنيش") and short answers ("Any swelling?" "No").
- **Left out, not just warned about.** Invented symptoms, durations, sides, medicines, inferred causes and mistranslations are removed from the note. They are listed under "Left out", and one click puts a statement back.
- **Arabic is no longer translated by the model.** It receives English key points from the word list. Patient statements the model missed are added from the same list.
- **Objective, Assessment and Plan are copied from the record** for conversation drafts, so nothing the patient said can become a finding, diagnosis or plan.
- **Contradictions:** the summary may not settle one ("1 month" vs "2 weeks"); both stay in Patient-reported with a conflict warning.
- **Booking reason:** a side or jaw that differs from the booking reason is now a conflict too. A screenshot check found the summary saying "lower right" (booking) while the patient said "left", with no warning.
- **Review screen:** the conversation stays next to the draft with numbered lines, held in the browser tab only. Patient-reported entries are edited in place and repeated ones are merged. A warning names the lines the draft may not cover.
- **Privacy fix:** 5c stored the model's raw answer, which could repeat the conversation word for word. Conversation drafts now store only the checked note. The left-out list is cleared on approval.
- **Hang fixed:** one search pattern looped forever on repeated spaces. It was found in testing, replaced, and has a regression test.

### Results (`docs/ai-eval/5c-hardened-gpu.json`, `5c-hardened-cpu.json`)
39 cases, 29 with a conversation (Egyptian, Gulf and standard Arabic, mixed, English). Unsupported claims are counted apart from warnings, against a hand-written account of what was said. A case is "accurate" only if nothing unsupported is shown and no expected fact is lost. An unsupported claim now fails the run even if a warning exists.

| | GPU (`-Repeat 2`) | CPU |
|---|---|---|
| Cases passed | 39/39, reproducible 39/39 | 39/39 (one run) |
| Unsupported statements written by the model | 14 of 176 | 18 of 179 |
| Unsupported statements shown to the doctor | 0 of 227 | 0 of 245 |
| Expected facts captured | 161 of 161 | 161 of 161 |
| Identifier leaks | 0 | 0 |
| Latency median / p95 | 1.9 s / 2.4 s | 8.3 s / 10.1 s |

**Re-scored once:** the first CPU run failed 2 cases. Both flagged statements were true (fair paraphrases the judge rejected). Reading all answers also found two real errors the judge had missed: a duration attached to the wrong symptom, and the dentist's finding placed in Subjective. Both were fixed in production and the judge now checks them, with its own tests. The table applies the final rules and judge to the stored answers of the same runs; the prompt did not change, so the model was not run again.

**These figures are optimistic:** the rules were corrected using these same cases. On five new cases written after the rules were frozen, the first run was fully right in only **2 of 5**:
- a retracted medicine was shown as taken;
- "no" to "does the pain wake you?" became "no pain" (the automatic judge missed this one; it was found by reading);
- a sister's disease raised a false conflict.

All three were fixed and the judge now checks denials. No untouched test set remains, so expect errors on new conversations.

### Tests
- Backend: 452 passed, 1 skipped (the real-model evaluation, run separately above), 0 failed. Web: 292 passed, typecheck clean. E2E 08 with the real model: 2/2 passed.
- New migration: `AssistantLeftOut` (one column). Applied only to the local test databases; nothing was deployed.

### Important files
- New: `src/Clinic.Api/Services/Assistant/SpokenFacts.cs` (word list, statement check), `ScribeReview.cs` (left out, merge, complete), `tests/Clinic.Api.Tests/AssistantEval/ScribeCases.cs`.
- Changed: `Scribe.cs`, `ClinicalAssistant.cs`, `AssistantEndpoints.cs`, `AssistantPanel.tsx`, `AssistantEvaluator.cs`, `ScribeTests.cs`.

### Limits
- **The word list is finite.** Unknown Arabic wording is not captured; its line number is flagged, but not always. Unknown English words are compared as plain words.
- **Arabic entries read like keywords** ("Left side, pain, back tooth, 1 week"), not sentences.
- **A conflict is flagged, not resolved:** the summary can still quote the booking reason's side next to the warning.
- **Relations can be lost:** which symptom a time belongs to is checked only by closeness. "Pain for 4 days, fever yesterday" still raises a false onset conflict.
- **Synthetic cases written by one author,** not clinical validation. The doctor's comparison with the conversation remains essential.
- The conversation is gone after a page reload and must be pasted again to compare.

## 5d: voice input and voice charting on this computer (2026-12-19)

### What it does
- **Recording a conversation:** in the assistant dialog the dentist ticks that the patient agreed, then uses **Start**, **Stop** or **Cancel**. The recording can be played back before it is turned into text. The limit is 5 minutes.
- **Languages:** Arabic, English, or "Detect", which decides for each stretch of speech between pauses. Nothing is translated.
- **Checking the text:** every line is editable, right-to-left or left-to-right by its language. Uncertain lines are marked. Who spoke is a guess the dentist can change. The corrected text goes to the 5c note workflow, with the same checks and approval.
- **Voice charting:** in the Dental chart step the dentist dictates up to 1 minute, for example "tooth 36 occlusal caries" or "سن 36 تسوس إطباقي". A preview shows each entry. Nothing is charted until the dentist confirms, and the visit must still be signed.
- **Only explicit commands count.** Fixed rules (not AI) need an FDI tooth number and a chart condition, and every word must belong to the charting vocabulary. Conversation, questions, negations and doubts are listed as not understood.
- **Nothing is kept:** the recording and the raw text are never written to disk, the database or the logs. The audit entry has the purpose, length, consent and model, never the content.

### Model and setup
- Whisper large-v3-turbo, Q5_0 (574 MB, MIT licence), through Whisper.net 1.9.1. One-time setup: `.\setup-speech-model.ps1` downloads it and checks its SHA-256. It needs no network afterwards.
- It uses the GPU through Vulkan when enough memory is free, otherwise the CPU (`Speech__Gpu=Off` forces the CPU). The language and speech models take turns (`InferenceGate`).

### Results with real audio (`docs/ai-eval/5d-speech-gpu.json`, `5d-speech-cpu.json`)

| | GPU | CPU |
|---|---|---|
| Word errors, English / Arabic | 0% / 9.6% | 0% / 9.6% |
| Time per second of audio (median, language chosen) | 0.05 s | 1.4 s |
| Load and first use | 5.4 s | 12.1 s |
| Stops after Cancel | 0.4 s | 0.3 s |
| Text invented from noise | none | none |

- GPU memory: 563 MB for speech, 1,510 MB with both models loaded.
- Other programs were running during the CPU run, so its times are pessimistic.

### Limits
- **The audio is limited.** English is synthetic (Windows voices). Arabic is 8 clips of people reading standard Arabic (FLEURS, CC-BY 4.0). **No Arabic dental speech, no real Egyptian conversation and no noisy clinic room was tested.** The Egyptian wording of chart commands was tested as text only.
- The first use on a computer took about 53 s. "Detect" on the CPU took 25–220 s per clip, so choose the language there.

## 5e: questions about the patient record (2026-12-19)

### What it does
- **Ask this record** on the patient page takes a question in English or Arabic. The answer lists the documented entries, each marked current, earlier, planned, missing or conflicting, with its date and a link to its source.
- **Rules choose the entries, not AI.** The language model may add a short wording above them. Each of its sentences must be supported by the listed entries, otherwise it is not shown. If the model is unavailable, the entries still appear.
- **Nothing found** gives "Not documented", never "no". A request for advice ("Can I prescribe…?") gets the relevant entries and a note that this does not recommend treatment.
- **One patient only:** the query reads only the open patient, with the same access rules as the record. Another person's name or chart code in the question gives a warning. The question is not stored, and the audit entry has no content.
- **Conflicts are shown,** for example caries still on the chart of a tooth whose filling was recorded.

### Results (`docs/ai-eval/5e-records-*.json`)
**First run on questions written after the rules were finished** (this is the honest figure):

| Set | Expected entries found | False statements shown |
|---|---|---|
| 22 questions, 2 new patients | 20 of 22 (one was a wrong expectation in the test) | 0 |
| 12 questions, 1 more new patient | 11 of 12 | 0 |

The misses led to general fixes, so these sets are no longer unseen:
- "Any history of hepatitis?" did not say that hepatitis is not documented;
- "What was prescribed after the extraction?" showed the extraction but not the prescription;
- a named month ("the July visit") was reported as not mentioned; it is now matched to entry dates.

**After the fixes,** all 47 questions pass on GPU and CPU:

| | GPU | CPU |
|---|---|---|
| Model wording, median / longest | 0.7–0.8 s / 1.6 s | 1.9–2.3 s / 5.5 s |
| Model sentences supported and shown | 39 of 64 | 41 of 66 |

### Limits
- The small model's wording is often rejected: for 14 of 35 worded questions only the entries appear. Its wording can be partial, so the entries are the answer.
- The rules know a fixed vocabulary. Synonyms can be missed: "painkiller" finds the NSAID allergy but also says the word is not in the record.
- The model words its answers in English, also for Arabic questions. Entries stay in the language they were written in.

## 5f: explanations for patients in English and Egyptian Arabic (2026-12-19)

### What it does
- **Explain to the patient** on the patient page: the dentist chooses up to 8 documented entries, gets a draft in English or Egyptian Arabic, edits it and approves it. Only then is it saved. Showing it in the portal is a separate step that can be withdrawn. It can also be printed. Nothing is sent automatically.
- **Sources:** signed visits and treatment plans only. A plan the patient has not accepted is worded as a proposal.
- **The text keeps three things apart:** what is recorded about this patient, general information (labelled as general) and what is not documented. It contains no success rates, costs, medicines or options that are not in the record.
- **Safeguards:**
  - the draft is not stored;
  - approval is refused if the record changed in between;
  - an approved text cannot be changed or deleted (database trigger), only withdrawn;
  - patients see only their own shared texts.

### Decision: fixed Arabic wording instead of AI
The small model's Arabic was tested and was not good enough: fragments, missing tooth numbers and some empty answers. Arabic therefore uses fixed sentences and the screen says it is not AI. In English the model may reword only the lines about the patient. A meaning check keeps the fixed sentence when anything changes. General information is always fixed text.

### Results (`docs/ai-eval/5f-explanations-gpu.json`, `5f-explanations-cpu.json`)

| 23 lines not used for tuning | GPU | CPU |
|---|---|---|
| Reworded and accepted | 15 | 16 |
| Rejected, fixed sentence kept | 7 | 6 |
| Unchanged | 1 | 1 |
| Median time per line | 1.1 s | 4.3 s |

I read every accepted line and found none false. The rejected ones included real errors, such as finished treatment described as planned.

### Limits
- **The fixed texts (about 38 terms, both languages) need review by a dentist and a native Egyptian Arabic speaker before real use.** Nobody qualified has checked them.
- A term outside that list is shown by its recorded name, without an explanation.

## 5g: choice of AI provider (2026-12-19)

### What it does
- **The default is unchanged:** the local Qwen model on GPU or CPU, with no external calls.
- **Optional server:** the same note, record-question and explanation features can use any server with an OpenAI-compatible API, set by configuration only (see `README.md`). Prompts, redaction and checks are the same. Speech always stays local.
- **Privacy:** a server on another computer is refused unless it uses HTTPS, external patient data is switched on, and a privacy approval is written in the configuration. The screens then say that text leaves the clinic.
- **Keys and failures:** the key never reaches the browser, the logs or error messages. There is a time limit, Cancel works, redirects are not followed, and a failing server never silently switches to another provider.
- **Status:** the clinical lead sees the provider, its state and the approval under **Audit log → AI**.

### Limits
- Tested only against a fake server on this computer. **No real external service was contacted,** so compatibility with a specific product is unproven.
- Removal of names and contact details is not perfect, and the remaining text is still clinical data.
- The AI evaluations apply to the local Qwen model only. Run `.\run-ai-eval.ps1` again for any other model.

## Final check of Phase 5 (2026-12-20)

| Check | Result |
|---|---|
| Complete backend suite | 625 passed, 0 failed, 4 skipped (the real-model evaluations, run separately) |
| Complete web suite, typecheck and build | 310 passed; no errors |
| Complete browser suite | 49 passed: 6 with the real models (08, 23, 24, 25) and 43 others |
| Speech evaluation, GPU and CPU | passed |
| Record questions, GPU and CPU | 47 of 47 after the fixes; first runs are in 5e |
| Explanations, GPU and CPU | passed |
| Note drafts from conversations (5c) | 39 of 39 on the GPU, rerun on the final code with the same quality figures; the CPU result is from 5c |

- **Covered by the tests:** other doctors and other roles are refused; names and contact details are removed from prompts; Cancel stops each model; audit entries have no clinical text; nothing is saved without approval.
- **Slow under load:** with the backend suite running at the same time, the two voice tests took 1.8 and 2.9 minutes, although both used the GPU. Expect a wait when speech is first used on a busy computer.

### Important files (5d–5g)
- **Speech:** `src/Clinic.Api/Services/Speech/`, `Endpoints/SpeechEndpoints.cs`, `Services/Assistant/InferenceGate.cs`, `apps/web/src/features/voice/`, `tests/fixtures/speech/`, `setup-speech-model.ps1`, `run-speech-eval.ps1`.
- **Record questions:** `Services/Records/`, `Endpoints/RecordQuestionEndpoints.cs`, `features/records/AskRecord.tsx`.
- **Explanations:** `Services/Explain/`, `Endpoints/ExplanationEndpoints.cs`, `src/Clinic.Domain/PatientExplanation.cs`, `features/explain/`.
- **Provider:** `Services/Assistant/OpenAiCompatibleModel.cs`, `LocalModel.cs`, `Endpoints/HealthEndpoints.cs`, the AI tab in `AdminPages.tsx`.
- **Tests:** `SpeechTests.cs`, `RecordQuestionTests.cs`, `ExplanationTests.cs`, `AiProviderTests.cs`, `AssistantEval/`, web `voice`, `askRecord`, `explain` and `monitoring` tests, E2E 23, 24 and 25.

### Needs the owner's decision
- **Database:** three new migrations (`AssistantScribe`, `AssistantLeftOut`, `PatientExplanations`) were applied only to the local test databases.
- **Review of the patient texts** by a dentist and a native Egyptian Arabic speaker.
- **Arabic dental recordings** (staged, with consent, no patients) to measure voice input properly.

All results come from synthetic cases written by one author. They are measurements, **not clinical validation**.
