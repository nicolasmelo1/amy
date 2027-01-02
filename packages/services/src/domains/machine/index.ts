import "./exceptions.js";
import { startMachine } from "./operations/start-machine.js";
import { stopMachine } from "./operations/stop-machine.js";
import { checkMount } from "./operations/check-mount.js";

export const machine = [
  startMachine,
  stopMachine,
  checkMount,
];
