import type { DeclaredOperation } from "@amykit/core";
import { brief } from "./brief/index.js";
import { config } from "./config/index.js";
import { contract } from "./contract/index.js";
import { discovery } from "./discovery/index.js";
import { install } from "./install/index.js";
import { machine } from "./machine/index.js";
import { plugins } from "./plugins/index.js";
import { queue } from "./queue/index.js";
import { setup } from "./setup/index.js";
import { skills } from "./skills/index.js";
import { status } from "./status/index.js";
import { work } from "./work/index.js";
import { workflows } from "./workflows/index.js";

/**
 * Every domain's operations, one spread per domain folder: `...work` for
 * `./work/index.js`. Nothing else is listed here, so a domain reaches every
 * door by being added once.
 */
export const operations: readonly DeclaredOperation[] = [
  ...brief,
  ...config,
  ...contract,
  ...discovery,
  ...install,
  ...machine,
  ...plugins,
  ...queue,
  ...setup,
  ...skills,
  ...status,
  ...work,
  ...workflows,
];
