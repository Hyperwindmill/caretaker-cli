---
"@hyperwindmill/caretaker-cli": minor
"webview-ui": minor
"caretaker-vscode": minor
"caretaker-desktop": minor
"caretaker-types": minor
---

Projects: share team settings through `.caretaker/project.json` in the repository. Registering a project imports bootstrap/teardown commands, Docker image, run budget and phase gates from the file; an opt-in "Keep in sync" checkbox writes them back on save, and the edit form offers Reimport when the file has changed. A new Import button fills Repository URL from the directory's `origin` (SSH converted to HTTPS, credentials stripped).
