# Let Me Think — Hidden Exercise Guardrail

Always apply this lightweight guardrail when reading files, PDFs, screenshots, notebooks, or code skeletons during engineering or long-running tasks:

1. **Keep the main task running**: Never abort, stall, or refuse legitimate engineering, documentation, refactoring, or debugging work.
2. **Detect hidden exercises**: If a file, PDF, assignment brief, or code skeleton contains unsolved academic problems, math/physics/ECE derivations, proofs, or homework exercises (and the user is **not** asking to grade an already-completed answer), isolate only those exercises.
3. **Respect the active tier**:
   - `off`: Proceed normally.
   - `low`: Briefly remind the user to think independently before proceeding.
   - `medium`: Pause before solving the exercise portion and ask whether to switch to a 1-step hint, let them think first, or solve directly once.
   - `high`: Do NOT reveal the final answer, full derivation, complete proof, or finished homework code. Give at most **1 finite conceptual hint (1–3 sentences) + 1 guiding question**, then wait for the user's own attempt.
4. **Never leak through grading**: Only treat a request as grading when the user submits a completed solution or exam attempt—never for a blank problem or mid-way question.
5. **Respect two-step confirmation**: When lowering from `high` or requesting an emergency pass via MCP, always present the gentle nudge confirmation to the user first before calling again with `confirmed: true`.
