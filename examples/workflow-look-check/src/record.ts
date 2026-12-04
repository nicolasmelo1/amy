import { WorkRecord } from "@amykit/core";

/**
 * The look being measured: the image it is compared against, and how far its
 * pixels may move before a person is asked. `threshold` is left out when the
 * record carries none, so the operation's own default applies.
 */
export interface LookRecord extends WorkRecord {
  readonly baseline: string;
  readonly threshold?: number;
}
