// Caretaker's API description (packages/cli/src/cli/web/openapi.ts), copied by that package's
// openapi.test.ts: never edited by hand. The board serves these routes to a remote planner.
export default {
 "openapi": "3.1.0",
 "info": {
  "title": "Caretaker API",
  "version": "0.0.0"
 },
 "tags": [
  {
   "name": "Projects"
  },
  {
   "name": "Tasks"
  }
 ],
 "components": {
  "securitySchemes": {
   "bearerAuth": {
    "type": "http",
    "scheme": "bearer",
    "description": "An API token (`ctk_…`). Not needed on the main port."
   }
  },
  "schemas": {
   "Ok": {
    "type": "object",
    "required": [
     "ok"
    ],
    "properties": {
     "ok": {
      "type": "boolean",
      "const": true
     }
    }
   },
   "Error": {
    "type": "object",
    "required": [
     "error"
    ],
    "properties": {
     "ok": {
      "type": "boolean",
      "const": false
     },
     "error": {
      "type": "string"
     }
    }
   },
   "ChecklistItem": {
    "type": "object",
    "required": [
     "id",
     "text",
     "status",
     "order"
    ],
    "properties": {
     "id": {
      "type": "string"
     },
     "text": {
      "type": "string"
     },
     "status": {
      "type": "string",
      "enum": [
       "pending",
       "in_progress",
       "done",
       "skipped"
      ]
     },
     "order": {
      "type": "integer",
      "description": "Position in the checklist, from 0."
     }
    }
   },
   "ChecklistItemInput": {
    "type": "object",
    "required": [
     "text"
    ],
    "properties": {
     "id": {
      "type": "string",
      "description": "Keep this id. Omit it to get a new one."
     },
     "text": {
      "type": "string",
      "minLength": 1
     },
     "status": {
      "type": "string",
      "enum": [
       "pending",
       "in_progress",
       "done",
       "skipped"
      ],
      "description": "Optional when creating a task (defaults to pending). Required when replacing a checklist."
     }
    }
   },
   "Task": {
    "type": "object",
    "required": [
     "id",
     "projectId",
     "seq",
     "title",
     "objective",
     "checklist",
     "status",
     "createdAt",
     "updatedAt"
    ],
    "properties": {
     "id": {
      "type": "string",
      "description": "Opaque. Do not parse it; use projectId and seq."
     },
     "projectId": {
      "type": "string"
     },
     "seq": {
      "type": "integer",
      "description": "Per-project sequence number, never reused."
     },
     "title": {
      "type": "string"
     },
     "objective": {
      "type": "string"
     },
     "checklist": {
      "type": "array",
      "items": {
       "$ref": "#/components/schemas/ChecklistItem"
      }
     },
     "status": {
      "type": "string",
      "enum": [
       "draft",
       "planning",
       "active",
       "reviewing",
       "paused",
       "blocked",
       "done"
      ],
      "description": "planning, active and reviewing are advanced by the scheduler. blocked needs a person: see blockedReason."
     },
     "blockedReason": {
      "type": [
       "string",
       "null"
      ],
      "description": "Why the task is blocked. Null otherwise."
     },
     "noProgressCount": {
      "type": "integer"
     },
     "maxNoProgress": {
      "type": "integer"
     },
     "lockedAt": {
      "type": [
       "string",
       "null"
      ],
      "description": "Set while a cycle is running."
     },
     "branch": {
      "type": [
       "string",
       "null"
      ],
      "description": "Git branch holding the task work, for projects in a git repository."
     },
     "worktreePath": {
      "type": [
       "string",
       "null"
      ],
      "description": "Null once the worktree is removed (done or discarded)."
     },
     "dockerContainer": {
      "type": [
       "string",
       "null"
      ]
     },
     "archived": {
      "type": "boolean"
     },
     "agentId": {
      "type": [
       "string",
       "null"
      ],
      "description": "Developer agent. Null falls back to the project, then to the first agent."
     },
     "plannerAgentId": {
      "type": [
       "string",
       "null"
      ],
      "description": "Planner agent. Null falls back to the developer."
     },
     "reviewerAgentId": {
      "type": [
       "string",
       "null"
      ],
      "description": "Reviewer agent. Null falls back to the developer."
     },
     "planningEnabled": {
      "type": [
       "boolean",
       "null"
      ],
      "description": "Planning phase before execution. true/false overrides the project; null inherits from it."
     },
     "reviewEnabled": {
      "type": [
       "boolean",
       "null"
      ],
      "description": "Review gate before done. true/false overrides the project; null inherits from it."
     },
     "sddEnabled": {
      "type": [
       "boolean",
       "null"
      ],
      "description": "Let the planner write markdown documents. true/false overrides the project; null inherits from it."
     },
     "maxRunSeconds": {
      "type": [
       "number",
       "null"
      ],
      "description": "Wall-clock budget of one cycle, in seconds. Null inherits."
     },
     "createdAt": {
      "type": "string",
      "format": "date-time"
     },
     "updatedAt": {
      "type": "string",
      "format": "date-time"
     }
    }
   },
   "TaskMessage": {
    "type": "object",
    "required": [
     "id",
     "taskId",
     "role",
     "messageType",
     "content",
     "createdAt"
    ],
    "properties": {
     "id": {
      "type": "integer"
     },
     "taskId": {
      "type": "string"
     },
     "role": {
      "type": "string",
      "enum": [
       "user",
       "assistant",
       "tool"
      ]
     },
     "messageType": {
      "type": "string",
      "enum": [
       "chat",
       "heartbeat",
       "heartbeat_live",
       "system",
       "block",
       "tool_call",
       "yield",
       "review",
       "plan",
       "cycle"
      ],
      "description": "chat: a note from a person or an agent handoff. plan / review: the planner and reviewer output. block: why the task was blocked. cycle: one autonomous run (see cycleRole and cycleOutcome). system: an audit note."
     },
     "content": {
      "type": "string"
     },
     "agentId": {
      "type": [
       "string",
       "null"
      ]
     },
     "agentLabel": {
      "type": [
       "string",
       "null"
      ],
      "description": "\"name · model\" of the agent that produced the message, as it was then."
     },
     "sessionId": {
      "type": [
       "string",
       "null"
      ],
      "description": "cycle messages: the session recording the run."
     },
     "sessionAgentId": {
      "type": [
       "string",
       "null"
      ]
     },
     "cycleRole": {
      "type": [
       "string",
       "null"
      ],
      "enum": [
       "developer",
       "planner",
       "reviewer",
       null
      ]
     },
     "cycleOutcome": {
      "type": [
       "string",
       "null"
      ],
      "enum": [
       "running",
       "handoff",
       "completed",
       "blocked",
       "plan",
       "review-pass",
       "review-changes",
       "aborted",
       "failed",
       null
      ],
      "description": "running until the cycle closes."
     },
     "createdAt": {
      "type": "string",
      "format": "date-time"
     }
    }
   },
   "Project": {
    "type": "object",
    "required": [
     "id",
     "name"
    ],
    "properties": {
     "id": {
      "type": "string",
      "description": "Slug chosen at creation, immutable."
     },
     "name": {
      "type": "string"
     },
     "description": {
      "type": "string"
     },
     "workingDir": {
      "type": "string",
      "description": "Blank for a remote-backed project using a managed clone."
     },
     "active": {
      "type": "boolean"
     },
     "agentId": {
      "type": [
       "string",
       "null"
      ],
      "description": "Developer agent. Null falls back to the project, then to the first agent."
     },
     "plannerAgentId": {
      "type": [
       "string",
       "null"
      ],
      "description": "Planner agent. Null falls back to the developer."
     },
     "reviewerAgentId": {
      "type": [
       "string",
       "null"
      ],
      "description": "Reviewer agent. Null falls back to the developer."
     },
     "planningEnabled": {
      "type": [
       "boolean",
       "null"
      ],
      "description": "Planning phase before execution. true/false overrides the project; null inherits from it."
     },
     "reviewEnabled": {
      "type": [
       "boolean",
       "null"
      ],
      "description": "Review gate before done. true/false overrides the project; null inherits from it."
     },
     "sddEnabled": {
      "type": [
       "boolean",
       "null"
      ],
      "description": "Let the planner write markdown documents. true/false overrides the project; null inherits from it."
     },
     "maxRunSeconds": {
      "type": [
       "number",
       "null"
      ],
      "description": "Wall-clock budget of one cycle, in seconds. Null inherits."
     },
     "bootstrapCommands": {
      "type": [
       "array",
       "null"
      ],
      "items": {
       "type": "string"
      },
      "description": "Run once in a new task worktree, each in its own shell."
     },
     "teardownCommands": {
      "type": [
       "array",
       "null"
      ],
      "items": {
       "type": "string"
      },
      "description": "Run once, before a task worktree is removed, each in its own shell. Failures never block."
     },
     "dockerImage": {
      "type": [
       "string",
       "null"
      ],
      "description": "Image reference, or a Dockerfile path, isolating the task runs."
     },
     "repositoryUrl": {
      "type": [
       "string",
       "null"
      ],
      "description": "HTTPS URL without credentials."
     },
     "repositoryToken": {
      "type": [
       "string",
       "null"
      ],
      "description": "Write-only in practice: read back as an encrypted value."
     }
    }
   },
   "ProjectInput": {
    "type": "object",
    "required": [
     "id",
     "name"
    ],
    "properties": {
     "id": {
      "type": "string",
      "pattern": "^[a-z0-9][a-z0-9-]*$"
     },
     "name": {
      "type": "string"
     },
     "description": {
      "type": "string"
     },
     "workingDir": {
      "type": "string"
     },
     "agentId": {
      "type": [
       "string",
       "null"
      ],
      "description": "Developer agent. Null falls back to the project, then to the first agent."
     },
     "plannerAgentId": {
      "type": [
       "string",
       "null"
      ],
      "description": "Planner agent. Null falls back to the developer."
     },
     "reviewerAgentId": {
      "type": [
       "string",
       "null"
      ],
      "description": "Reviewer agent. Null falls back to the developer."
     },
     "planningEnabled": {
      "type": [
       "boolean",
       "null"
      ],
      "description": "Planning phase before execution. true/false overrides the project; null inherits from it."
     },
     "reviewEnabled": {
      "type": [
       "boolean",
       "null"
      ],
      "description": "Review gate before done. true/false overrides the project; null inherits from it."
     },
     "sddEnabled": {
      "type": [
       "boolean",
       "null"
      ],
      "description": "Let the planner write markdown documents. true/false overrides the project; null inherits from it."
     },
     "maxRunSeconds": {
      "type": [
       "number",
       "null"
      ],
      "description": "Wall-clock budget of one cycle, in seconds. Null inherits."
     },
     "bootstrapCommands": {
      "type": "array",
      "items": {
       "type": "string"
      }
     },
     "teardownCommands": {
      "type": "array",
      "items": {
       "type": "string"
      }
     },
     "dockerImage": {
      "type": "string"
     },
     "repositoryUrl": {
      "type": "string"
     },
     "repositoryToken": {
      "type": "string"
     }
    }
   },
   "TaskInput": {
    "type": "object",
    "required": [
     "title",
     "objective"
    ],
    "properties": {
     "title": {
      "type": "string"
     },
     "objective": {
      "type": "string"
     },
     "checklist": {
      "type": "array",
      "items": {
       "$ref": "#/components/schemas/ChecklistItemInput"
      }
     },
     "startActive": {
      "type": "boolean",
      "description": "true starts the task at once (planning, or active when planning is off). Default: draft."
     },
     "agentId": {
      "type": [
       "string",
       "null"
      ],
      "description": "Developer agent. Null falls back to the project, then to the first agent."
     },
     "plannerAgentId": {
      "type": [
       "string",
       "null"
      ],
      "description": "Planner agent. Null falls back to the developer."
     },
     "reviewerAgentId": {
      "type": [
       "string",
       "null"
      ],
      "description": "Reviewer agent. Null falls back to the developer."
     },
     "planningEnabled": {
      "type": [
       "boolean",
       "null"
      ],
      "description": "Planning phase before execution. true/false overrides the project; null inherits from it."
     },
     "reviewEnabled": {
      "type": [
       "boolean",
       "null"
      ],
      "description": "Review gate before done. true/false overrides the project; null inherits from it."
     },
     "sddEnabled": {
      "type": [
       "boolean",
       "null"
      ],
      "description": "Let the planner write markdown documents. true/false overrides the project; null inherits from it."
     },
     "maxRunSeconds": {
      "type": [
       "number",
       "null"
      ],
      "description": "Wall-clock budget of one cycle, in seconds. Null inherits."
     }
    }
   }
  }
 },
 "paths": {
  "/api/projects": {
   "get": {
    "tags": [
     "Projects"
    ],
    "summary": "List projects",
    "responses": {
     "200": {
      "description": "The configured projects.",
      "content": {
       "application/json": {
        "schema": {
         "type": "array",
         "items": {
          "$ref": "#/components/schemas/Project"
         }
        }
       }
      }
     }
    }
   },
   "post": {
    "tags": [
     "Projects"
    ],
    "summary": "Create a project",
    "requestBody": {
     "required": true,
     "content": {
      "application/json": {
       "schema": {
        "$ref": "#/components/schemas/ProjectInput"
       }
      }
     }
    },
    "responses": {
     "200": {
      "description": "Created.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Ok"
        }
       }
      }
     },
     "400": {
      "description": "Invalid or duplicate id, or a repository URL that is not credential-free HTTPS.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Error"
        }
       }
      }
     }
    }
   }
  },
  "/api/projects/{id}": {
   "delete": {
    "tags": [
     "Projects"
    ],
    "summary": "Delete a project with its tasks",
    "description": "Removes the project, every task and message in it, and its managed repository clone. A working directory you chose is never touched.",
    "parameters": [
     {
      "name": "id",
      "in": "path",
      "required": true,
      "description": "Project id.",
      "schema": {
       "type": "string",
       "pattern": "^[a-z0-9][a-z0-9-]*$"
      }
     }
    ],
    "responses": {
     "200": {
      "description": "Deleted.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Ok"
        }
       }
      }
     },
     "400": {
      "description": "Invalid id.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Error"
        }
       }
      }
     }
    }
   }
  },
  "/api/projects/{id}/sync": {
   "post": {
    "tags": [
     "Projects"
    ],
    "summary": "Clone or pull the project repository",
    "description": "Progress is streamed as newline-delimited JSON; a failure arrives as a line with step \"error\".",
    "parameters": [
     {
      "name": "id",
      "in": "path",
      "required": true,
      "description": "Project id.",
      "schema": {
       "type": "string",
       "pattern": "^[a-z0-9][a-z0-9-]*$"
      }
     }
    ],
    "responses": {
     "200": {
      "description": "Progress lines.",
      "content": {
       "application/x-ndjson": {
        "schema": {
         "type": "object",
         "properties": {
          "step": {
           "type": "string"
          }
         }
        }
       }
      }
     },
     "400": {
      "description": "Invalid id, or the project has no repository URL.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Error"
        }
       }
      }
     },
     "404": {
      "description": "No project with this id.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Error"
        }
       }
      }
     },
     "409": {
      "description": "A sync is already running.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Error"
        }
       }
      }
     }
    }
   }
  },
  "/api/projects/{id}/repo-status": {
   "get": {
    "tags": [
     "Projects"
    ],
    "summary": "State of the project repository on disk",
    "parameters": [
     {
      "name": "id",
      "in": "path",
      "required": true,
      "description": "Project id.",
      "schema": {
       "type": "string",
       "pattern": "^[a-z0-9][a-z0-9-]*$"
      }
     }
    ],
    "responses": {
     "200": {
      "description": "Derived at request time, never stored.",
      "content": {
       "application/json": {
        "schema": {
         "type": "object",
         "required": [
          "state"
         ],
         "properties": {
          "state": {
           "type": "string"
          }
         },
         "additionalProperties": true
        }
       }
      }
     },
     "400": {
      "description": "Invalid id, or the project has no repository URL.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Error"
        }
       }
      }
     },
     "404": {
      "description": "No project with this id.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Error"
        }
       }
      }
     }
    }
   }
  },
  "/api/projects/{id}/tasks": {
   "get": {
    "tags": [
     "Tasks"
    ],
    "summary": "List the tasks of a project",
    "description": "An unknown project answers an empty list. Without `after` and `limit` every task comes back, in storage order. With either, tasks come ordered by `seq`: page with `limit` and pass the `seq` of the last task received as `after`; a page shorter than `limit` is the end.",
    "parameters": [
     {
      "name": "id",
      "in": "path",
      "required": true,
      "description": "Project id.",
      "schema": {
       "type": "string",
       "pattern": "^[a-z0-9][a-z0-9-]*$"
      }
     },
     {
      "name": "archived",
      "in": "query",
      "description": "true includes archived tasks.",
      "schema": {
       "type": "string",
       "enum": [
        "true"
       ]
      }
     },
     {
      "name": "after",
      "in": "query",
      "required": false,
      "description": "Return only tasks with a seq greater than this one.",
      "schema": {
       "type": "integer",
       "minimum": 0
      }
     },
     {
      "name": "limit",
      "in": "query",
      "required": false,
      "description": "At most this many tasks.",
      "schema": {
       "type": "integer",
       "minimum": 1,
       "maximum": 500
      }
     }
    ],
    "responses": {
     "200": {
      "description": "Tasks, with status, checklist and blockedReason.",
      "content": {
       "application/json": {
        "schema": {
         "type": "array",
         "items": {
          "$ref": "#/components/schemas/Task"
         }
        }
       }
      }
     },
     "400": {
      "description": "`after` or `limit` is not a valid integer, or `limit` is outside 1..500.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Error"
        }
       }
      }
     }
    }
   },
   "post": {
    "tags": [
     "Tasks"
    ],
    "summary": "Create a task",
    "description": "Tasks advance only while a web server process is running.",
    "parameters": [
     {
      "name": "id",
      "in": "path",
      "required": true,
      "description": "Project id.",
      "schema": {
       "type": "string",
       "pattern": "^[a-z0-9][a-z0-9-]*$"
      }
     }
    ],
    "requestBody": {
     "required": true,
     "content": {
      "application/json": {
       "schema": {
        "$ref": "#/components/schemas/TaskInput"
       }
      }
     }
    },
    "responses": {
     "200": {
      "description": "The created task, with its id and the ids of its checklist items.",
      "content": {
       "application/json": {
        "schema": {
         "type": "object",
         "required": [
          "ok",
          "task"
         ],
         "properties": {
          "ok": {
           "type": "boolean",
           "const": true
          },
          "task": {
           "$ref": "#/components/schemas/Task"
          }
         }
        }
       }
      }
     },
     "400": {
      "description": "Unknown agent id, or an invalid checklist.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Error"
        }
       }
      }
     }
    }
   }
  },
  "/api/tasks/{id}": {
   "patch": {
    "tags": [
     "Tasks"
    ],
    "summary": "Change the title or the objective",
    "description": "An absent key is left unchanged. The next cycle reads the new text; a running one is not interrupted.",
    "parameters": [
     {
      "name": "id",
      "in": "path",
      "required": true,
      "description": "Task id.",
      "schema": {
       "type": "string",
       "pattern": "^[a-z0-9][a-z0-9-]*$"
      }
     }
    ],
    "requestBody": {
     "required": true,
     "content": {
      "application/json": {
       "schema": {
        "type": "object",
        "minProperties": 1,
        "properties": {
         "title": {
          "type": "string",
          "minLength": 1
         },
         "objective": {
          "type": "string"
         }
        }
       }
      }
     }
    },
    "responses": {
     "200": {
      "description": "The stored values.",
      "content": {
       "application/json": {
        "schema": {
         "type": "object",
         "properties": {
          "ok": {
           "type": "boolean",
           "const": true
          },
          "title": {
           "type": "string"
          },
          "objective": {
           "type": "string"
          }
         }
        }
       }
      }
     },
     "400": {
      "description": "Nothing to update, a wrong type, or a blank title.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Error"
        }
       }
      }
     },
     "404": {
      "description": "No task with this id.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Error"
        }
       }
      }
     }
    }
   },
   "delete": {
    "tags": [
     "Tasks"
    ],
    "summary": "Delete a task and its messages",
    "description": "Permanent. The worktree is removed; the branch is pushed first when the project has a repository.",
    "parameters": [
     {
      "name": "id",
      "in": "path",
      "required": true,
      "description": "Task id.",
      "schema": {
       "type": "string",
       "pattern": "^[a-z0-9][a-z0-9-]*$"
      }
     }
    ],
    "responses": {
     "200": {
      "description": "Deleted.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Ok"
        }
       }
      }
     },
     "404": {
      "description": "No task with this id.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Error"
        }
       }
      }
     },
     "409": {
      "description": "The task is running. Pause it or wait for the cycle to end.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Error"
        }
       }
      }
     }
    }
   }
  },
  "/api/tasks/{id}/messages": {
   "get": {
    "tags": [
     "Tasks"
    ],
    "summary": "Read the task thread",
    "description": "Oldest first (by message id). An unknown task answers an empty list. Without `after` and `limit` the whole thread comes back. To read a long thread in bounded responses, page with `limit` and pass the id of the last message received as `after`; a page shorter than `limit` is the end. To follow a thread, keep the last id and ask only for what came `after` it.",
    "parameters": [
     {
      "name": "id",
      "in": "path",
      "required": true,
      "description": "Task id.",
      "schema": {
       "type": "string",
       "pattern": "^[a-z0-9][a-z0-9-]*$"
      }
     },
     {
      "name": "after",
      "in": "query",
      "required": false,
      "description": "Return only messages with an id greater than this one.",
      "schema": {
       "type": "integer",
       "minimum": 0
      }
     },
     {
      "name": "limit",
      "in": "query",
      "required": false,
      "description": "At most this many messages.",
      "schema": {
       "type": "integer",
       "minimum": 1,
       "maximum": 500
      }
     }
    ],
    "responses": {
     "200": {
      "description": "Messages.",
      "content": {
       "application/json": {
        "schema": {
         "type": "array",
         "items": {
          "$ref": "#/components/schemas/TaskMessage"
         }
        }
       }
      }
     },
     "400": {
      "description": "`after` or `limit` is not a valid integer, or `limit` is outside 1..500.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Error"
        }
       }
      }
     }
    }
   },
   "post": {
    "tags": [
     "Tasks"
    ],
    "summary": "Send a message to the task",
    "description": "Stored as a chat message from a person, read by the agent on its next cycle. It also reactivates the task whatever its status — paused, blocked and done included — so read the status first if that is not wanted.",
    "parameters": [
     {
      "name": "id",
      "in": "path",
      "required": true,
      "description": "Task id.",
      "schema": {
       "type": "string",
       "pattern": "^[a-z0-9][a-z0-9-]*$"
      }
     }
    ],
    "requestBody": {
     "required": true,
     "content": {
      "application/json": {
       "schema": {
        "type": "object",
        "required": [
         "content"
        ],
        "properties": {
         "content": {
          "type": "string"
         }
        }
       }
      }
     }
    },
    "responses": {
     "200": {
      "description": "Stored.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Ok"
        }
       }
      }
     }
    }
   }
  },
  "/api/tasks/{id}/status": {
   "post": {
    "tags": [
     "Tasks"
    ],
    "summary": "Pause, block or reactivate a task",
    "description": "\"active\" reactivates: the task goes to planning when planning is on and no plan exists yet, otherwise to active, and blockedReason is cleared. Any other status is stored as given and aborts the cycle in flight. An unknown task still answers ok.",
    "parameters": [
     {
      "name": "id",
      "in": "path",
      "required": true,
      "description": "Task id.",
      "schema": {
       "type": "string",
       "pattern": "^[a-z0-9][a-z0-9-]*$"
      }
     }
    ],
    "requestBody": {
     "required": true,
     "content": {
      "application/json": {
       "schema": {
        "type": "object",
        "required": [
         "status"
        ],
        "properties": {
         "status": {
          "type": "string",
          "enum": [
           "active",
           "paused",
           "blocked",
           "draft",
           "done"
          ]
         }
        }
       }
      }
     }
    },
    "responses": {
     "200": {
      "description": "Applied.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Ok"
        }
       }
      }
     }
    }
   }
  },
  "/api/tasks/{id}/checklist": {
   "put": {
    "tags": [
     "Tasks"
    ],
    "summary": "Replace the checklist",
    "description": "Items with an id keep it, the others get a new one. Order follows the array. Every item needs a status.",
    "parameters": [
     {
      "name": "id",
      "in": "path",
      "required": true,
      "description": "Task id.",
      "schema": {
       "type": "string",
       "pattern": "^[a-z0-9][a-z0-9-]*$"
      }
     }
    ],
    "requestBody": {
     "required": true,
     "content": {
      "application/json": {
       "schema": {
        "type": "object",
        "required": [
         "checklist"
        ],
        "properties": {
         "checklist": {
          "type": "array",
          "items": {
           "$ref": "#/components/schemas/ChecklistItemInput"
          }
         }
        }
       }
      }
     }
    },
    "responses": {
     "200": {
      "description": "The stored checklist.",
      "content": {
       "application/json": {
        "schema": {
         "type": "object",
         "required": [
          "ok",
          "checklist"
         ],
         "properties": {
          "ok": {
           "type": "boolean",
           "const": true
          },
          "checklist": {
           "type": "array",
           "items": {
            "$ref": "#/components/schemas/ChecklistItem"
           }
          }
         }
        }
       }
      }
     },
     "400": {
      "description": "Blank text, a missing or unknown status, or a duplicate id.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Error"
        }
       }
      }
     },
     "404": {
      "description": "No task with this id.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Error"
        }
       }
      }
     }
    }
   }
  },
  "/api/tasks/{id}/checklist-item": {
   "post": {
    "tags": [
     "Tasks"
    ],
    "summary": "Set the status of one checklist item",
    "description": "An unknown task or item still answers ok and changes nothing.",
    "parameters": [
     {
      "name": "id",
      "in": "path",
      "required": true,
      "description": "Task id.",
      "schema": {
       "type": "string",
       "pattern": "^[a-z0-9][a-z0-9-]*$"
      }
     }
    ],
    "requestBody": {
     "required": true,
     "content": {
      "application/json": {
       "schema": {
        "type": "object",
        "required": [
         "itemId",
         "status"
        ],
        "properties": {
         "itemId": {
          "type": "string"
         },
         "status": {
          "type": "string",
          "enum": [
           "pending",
           "in_progress",
           "done",
           "skipped"
          ]
         }
        }
       }
      }
     }
    },
    "responses": {
     "200": {
      "description": "Applied.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Ok"
        }
       }
      }
     },
     "400": {
      "description": "Unknown status.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Error"
        }
       }
      }
     }
    }
   }
  },
  "/api/tasks/{id}/agent": {
   "patch": {
    "tags": [
     "Tasks"
    ],
    "summary": "Assign the agent of a role",
    "parameters": [
     {
      "name": "id",
      "in": "path",
      "required": true,
      "description": "Task id.",
      "schema": {
       "type": "string",
       "pattern": "^[a-z0-9][a-z0-9-]*$"
      }
     }
    ],
    "requestBody": {
     "required": true,
     "content": {
      "application/json": {
       "schema": {
        "type": "object",
        "properties": {
         "agentId": {
          "type": [
           "string",
           "null"
          ],
          "description": "Null clears the override."
         },
         "role": {
          "type": "string",
          "enum": [
           "developer",
           "planner",
           "reviewer"
          ],
          "default": "developer"
         }
        }
       }
      }
     }
    },
    "responses": {
     "200": {
      "description": "The assignment.",
      "content": {
       "application/json": {
        "schema": {
         "type": "object",
         "properties": {
          "ok": {
           "type": "boolean",
           "const": true
          },
          "role": {
           "type": "string"
          },
          "agentId": {
           "type": [
            "string",
            "null"
           ]
          }
         }
        }
       }
      }
     },
     "400": {
      "description": "Unknown agent id.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Error"
        }
       }
      }
     },
     "404": {
      "description": "No task with this id.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Error"
        }
       }
      }
     },
     "409": {
      "description": "The task is running. Pause it or wait for the cycle to end.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Error"
        }
       }
      }
     }
    }
   }
  },
  "/api/tasks/{id}/flags": {
   "patch": {
    "tags": [
     "Tasks"
    ],
    "summary": "Set the phase gates and the time budget",
    "description": "An absent key is left unchanged; null goes back to inheriting from the project.",
    "parameters": [
     {
      "name": "id",
      "in": "path",
      "required": true,
      "description": "Task id.",
      "schema": {
       "type": "string",
       "pattern": "^[a-z0-9][a-z0-9-]*$"
      }
     }
    ],
    "requestBody": {
     "required": true,
     "content": {
      "application/json": {
       "schema": {
        "type": "object",
        "properties": {
         "planningEnabled": {
          "type": [
           "boolean",
           "null"
          ],
          "description": "Planning phase before execution. true/false overrides the project; null inherits from it."
         },
         "reviewEnabled": {
          "type": [
           "boolean",
           "null"
          ],
          "description": "Review gate before done. true/false overrides the project; null inherits from it."
         },
         "sddEnabled": {
          "type": [
           "boolean",
           "null"
          ],
          "description": "Let the planner write markdown documents. true/false overrides the project; null inherits from it."
         },
         "maxRunSeconds": {
          "type": [
           "number",
           "null"
          ],
          "description": "Wall-clock budget of one cycle, in seconds. Null inherits."
         }
        }
       }
      }
     }
    },
    "responses": {
     "200": {
      "description": "The stored values.",
      "content": {
       "application/json": {
        "schema": {
         "type": "object",
         "additionalProperties": true
        }
       }
      }
     },
     "404": {
      "description": "No task with this id.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Error"
        }
       }
      }
     }
    }
   }
  },
  "/api/tasks/{id}/archive": {
   "post": {
    "tags": [
     "Tasks"
    ],
    "summary": "Archive a task",
    "description": "Hidden from the default list and skipped by the scheduler. An active or reviewing task is paused.",
    "parameters": [
     {
      "name": "id",
      "in": "path",
      "required": true,
      "description": "Task id.",
      "schema": {
       "type": "string",
       "pattern": "^[a-z0-9][a-z0-9-]*$"
      }
     }
    ],
    "responses": {
     "200": {
      "description": "Archived.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Ok"
        }
       }
      }
     },
     "404": {
      "description": "No task with this id.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Error"
        }
       }
      }
     }
    }
   }
  },
  "/api/tasks/{id}/unarchive": {
   "post": {
    "tags": [
     "Tasks"
    ],
    "summary": "Unarchive a task",
    "parameters": [
     {
      "name": "id",
      "in": "path",
      "required": true,
      "description": "Task id.",
      "schema": {
       "type": "string",
       "pattern": "^[a-z0-9][a-z0-9-]*$"
      }
     }
    ],
    "responses": {
     "200": {
      "description": "Unarchived.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Ok"
        }
       }
      }
     },
     "404": {
      "description": "No task with this id.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Error"
        }
       }
      }
     }
    }
   }
  },
  "/api/tasks/{id}/discard-worktree": {
   "post": {
    "tags": [
     "Tasks"
    ],
    "summary": "Remove the task worktree, keeping the branch",
    "description": "The branch is pushed first when the project has a repository; a failed push keeps the worktree.",
    "parameters": [
     {
      "name": "id",
      "in": "path",
      "required": true,
      "description": "Task id.",
      "schema": {
       "type": "string",
       "pattern": "^[a-z0-9][a-z0-9-]*$"
      }
     }
    ],
    "responses": {
     "200": {
      "description": "Removed.",
      "content": {
       "application/json": {
        "schema": {
         "type": "object",
         "properties": {
          "ok": {
           "type": "boolean",
           "const": true
          },
          "branch": {
           "type": [
            "string",
            "null"
           ]
          }
         }
        }
       }
      }
     },
     "400": {
      "description": "The task has no worktree.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Error"
        }
       }
      }
     },
     "404": {
      "description": "No task with this id.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Error"
        }
       }
      }
     },
     "409": {
      "description": "The task is running. Pause it or wait for the cycle to end.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Error"
        }
       }
      }
     },
     "500": {
      "description": "The push failed; the worktree is kept.",
      "content": {
       "application/json": {
        "schema": {
         "$ref": "#/components/schemas/Error"
        }
       }
      }
     }
    }
   }
  }
 }
};
