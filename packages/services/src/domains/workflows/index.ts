import "./exceptions.js";
import { newWorkflow } from "./operations/new-workflow.js";
import { addWorkflow } from "./operations/add-workflow.js";
import { checkWorkflow } from "./operations/check-workflow.js";
import { patchWorkflow } from "./operations/patch-workflow.js";
import { listWorkflows } from "./operations/list-workflows.js";

export const workflows = [
  newWorkflow,
  addWorkflow,
  checkWorkflow,
  patchWorkflow,
  listWorkflows,
];
