# Speech fixtures

- `en-*.wav`: invented dialogue spoken by the voices built into Windows (`make-english-fixtures.ps1`). No real person or patient.
- `ar-eg-fleurs-*.wav`: eight clips read by Egyptian speakers, from the public research dataset Google FLEURS (`ar_eg`, validation split),
  licence CC-BY 4.0 (Conneau et al., "FLEURS: Few-shot Learning Evaluation of Universal Representations of Speech", 2022),
  converted to 16-bit WAV. General news and encyclopedia sentences in Standard Arabic, not clinical speech and not patients.
- `fixtures.json`: what was said, the key facts and the chart entries to expect.
