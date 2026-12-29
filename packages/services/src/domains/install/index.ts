import "./exceptions.js";
import { updateInstall } from "./operations/update-install.js";
import { runDoctor } from "./operations/run-doctor.js";

export const install = [
  updateInstall,
  runDoctor,
];
