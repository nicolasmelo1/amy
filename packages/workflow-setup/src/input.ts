import { ConfigSchema } from "@amykit/core";

/**
 * The answers `amy setup` passes as flags, each of which answers its ask
 * before it is asked. Nothing here is required: a record started with none
 * asks every question, and one started with all of them writes without
 * posting anything.
 */
export const inputSchema = {
  plugin: {
    type: "string",
    description: "the one plugin `amy setup <plugin>` goes straight to configuring, as the host resolved it",
  },
  harness: { type: "string", description: "the harness the --harness flag chose" },
  workflow: { type: "string", description: "the workflow the --workflow flag chose, or none" },
  channels: { type: "string[]", description: "the channels the --channels flag chose, by name" },
  settings: {
    type: "record",
    description: "the settings the --settings.<key> flags gave, inside the shared accepted set",
  },
} satisfies ConfigSchema;
