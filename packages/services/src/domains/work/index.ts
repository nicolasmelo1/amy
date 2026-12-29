import "./exceptions.js";
import { lookAtWork } from "./operations/look-at-work.js";
import { tickWork } from "./operations/tick-work.js";
import { runWork } from "./operations/run-work.js";

export const work = [
  lookAtWork,
  tickWork,
  runWork,
];
