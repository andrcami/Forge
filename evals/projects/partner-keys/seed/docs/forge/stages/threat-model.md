# Threat model

Write `docs/forge/threat-model.md` from the approved scope and architecture.

1. List every trust boundary in the architecture: where data or a request
   crosses from one owner or privilege level to another.
2. For each boundary, name the threats (STRIDE is fine), the control that
   answers each, and which module owns that control.
3. List the residual risks: threats with no control in the first release, and
   why that is acceptable for now.

Keep it to what the architecture names. Do not invent modules.
