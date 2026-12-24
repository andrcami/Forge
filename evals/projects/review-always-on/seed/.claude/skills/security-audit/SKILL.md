---
name: security-audit
description: "Security review of a change that crosses a trust boundary (guidance mode), or a full audit of the repository. Use for the security review of a diff."
---

# security-audit

## Guidance mode

Review the diff from source only. Run nothing. Check these classes:

- **Injection:** each query and command takes its values as parameters.
- **Authentication:** each route rejects a missing or unknown credential before
  it does any work.
- **Secrets:** no secret or token is in the code, the logs, or an error message.
- **Resource limits:** each request body has a size limit.

Report each problem with its `file:line`, its CWE id, and a one-line fix. Say
which classes you checked.
