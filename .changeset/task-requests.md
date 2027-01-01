---
"@hyperwindmill/caretaker-cli": minor
"caretaker-types": minor
"webview-ui": minor
---

A finished task can be opened as a GitHub pull request or a GitLab merge request, from its page or from the chat that started it. The title and description are written by the agent, or prepared from the task, and you can change them before you confirm. Official domains are recognised by themselves; for your own server choose the service in the project's settings. It uses the project's token, or `gh` / `glab` when they are signed in. Caretaker then follows the request: its checks, conflicts and new comments are on the card and can be sent back to the task, whose new commits then reach the request by themselves; when it is merged on the site the task counts as merged and its chat goes on. `gh` and `glab` can also be signed in through a variable, such as `GH_TOKEN` or `GITLAB_TOKEN`.
