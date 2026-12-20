---
'@hyperwindmill/caretaker-cli': minor
---

Caretaker is now released under the MIT license (previous releases, up to 0.47.0, were FSL-1.1-MIT). The orchestration protocol, the project and task API description and the task phase rules moved to the new `@hyperwindmill/caretaker-protocol` package, which the CLI and the `caretaker-tasks` board now use; behaviour is unchanged except that an orchestrator message under an unknown approval policy now waits for approval, as the board already did.
