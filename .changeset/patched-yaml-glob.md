---
"@hyperwindmill/caretaker-cli": patch
---

Dependencies: `js-yaml` 4.3.3 and `glob` 15.0.20, which fix three published security advisories. Caretaker itself never calls either library: they come in through the store and the build tools.
