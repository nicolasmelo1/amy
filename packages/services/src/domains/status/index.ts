import "./exceptions.js";
import { getStatus } from "./operations/get-status.js";
import { getBudget } from "./operations/get-budget.js";

export const status = [
  getStatus,
  getBudget,
];
