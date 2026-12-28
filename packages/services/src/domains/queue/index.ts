import { pruneQueue } from "./operations/prune-queue.js";
import { recoverQueue } from "./operations/recover-queue.js";

export const queue = [
  pruneQueue,
  recoverQueue,
];
