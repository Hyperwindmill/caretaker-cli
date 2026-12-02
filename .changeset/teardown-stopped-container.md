---
"@hyperwindmill/caretaker-cli": patch
---

Teardown now revives a stopped task container before running `teardownCommands` (discard and delete are exactly the paths where the container is no longer ensured by a tick), records a clear skip message when the container is gone or cannot be started instead of failing every entry with a confusing exec error, and reports an in-container timeout as "timed out" rather than a bogus exit code.
