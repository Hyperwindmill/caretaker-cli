# Remote orchestration

A caretaker instance (web app or desktop app) can register with a remote **orchestrator**, poll it for commands against the project and task API, and send back the results. caretaker opens every connection itself, so it works behind NAT and proxies with no inbound port.

::: tip Need a ready-to-use orchestrator?
Check out [Caretaker Platform](https://github.com/Hyperwindmill/caretaker-platform), an open-source issue tracker and task manager that speaks this protocol: it registers your caretaker instances and drives their projects and tasks from one place.
:::

## Set it up

In **Settings → Orchestration**, set:

- an `https://` endpoint (`http://` is accepted on loopback, for testing)
- a bearer token, stored encrypted
- a poll interval, 5–3600 s (default 15). It is the longest wait: while results are waiting to be delivered, caretaker polls again at once, so a chain of commands does not wait an interval per step.

**Test connection** checks reachability and the token before you save.

## Approval policy

- **Ask me before applying changes** (default): `GET` requests run at once. `POST`, `PUT`, `PATCH` and `DELETE` wait in the **Waiting for approval** inbox until you **Approve** or **Reject** them.
- **Apply automatically**: every allowed command runs on arrival.

::: warning What the orchestrator can do
With automatic approval, the orchestrator can create a project with bootstrap commands and activate a task, which means running code on your machine. Ask-first is the brake.
:::

Only the documented project and task routes are accepted. Anything else is refused without reaching the app.

## Try it locally

```bash
caretaker-cli orchestrator-demo --token my-secret --port 4000
caretaker-cli web --port 3000
```

In **Settings → Orchestration** set endpoint `http://127.0.0.1:4000` and token `my-secret`, enable and save. Then queue a command for the instance id listed by `GET http://127.0.0.1:4000/instances`:

```bash
curl -X POST http://127.0.0.1:4000/instances/<instanceId>/messages \
  -H "Authorization: Bearer my-secret" -H "Content-Type: application/json" \
  -d '{"method":"GET","path":"/api/projects"}'
```

To build your own orchestrator, see the [orchestration protocol](./orchestration-protocol). For one that is ready to use, see [Caretaker Platform](https://github.com/Hyperwindmill/caretaker-platform).

The [task board for the Claude desktop app](./tasks-board) speaks the same protocol, so one orchestrator can drive both.
