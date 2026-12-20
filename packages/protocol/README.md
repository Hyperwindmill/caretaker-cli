# @hyperwindmill/caretaker-protocol

What a Caretaker executor and an orchestrator share, with no runtime dependencies:

- **Protocol v1** (`envelope.js`): the types of `/health`, `/register` and `/poll`, the REST envelope an orchestrator sends and the result an executor returns, and the rules both sides apply to them (`parseMessage`, `needsApproval`, `validateEndpoint`, `clampPollSeconds`, `endpointUrl`).
- **The task API** (`openapi.js`): the OpenAPI 3.1 description of the project and task routes (`openApiDocument`, `paths`, `schemas`), types for the objects they answer with, and `isDocumentedRoute`, the allowlist an executor applies to every message.
- **The task phases** (`phases.js`): statuses, roles, message types and cycle outcomes, the transitions as a table, and the rules as pure functions (`activationPhase`, `completionPhase`, `reviewTransition`, `parseReviewVerdict`).

The protocol itself is specified in [docs/orchestration-protocol.md](https://github.com/Hyperwindmill/caretaker-cli/blob/main/docs/orchestration-protocol.md).

```js
import { parseMessage, isDocumentedRoute, reviewTransition } from '@hyperwindmill/caretaker-protocol';

const message = parseMessage(raw);
if (message && !('error' in message) && isDocumentedRoute(message.method, new URL(message.path, 'http://x').pathname)) {
  // apply it
}
```

Each module is also importable on its own (`@hyperwindmill/caretaker-protocol/envelope`, `/openapi`, `/phases`). The modules are plain ES modules with JSDoc types and the package ships `.d.ts` files for TypeScript.

Used by [Caretaker](https://github.com/Hyperwindmill/caretaker-cli) itself (`caretaker-cli`) and by its `caretaker-tasks` board, which ships these files as they are because it has no build step.

## License

[MIT](./LICENSE)
