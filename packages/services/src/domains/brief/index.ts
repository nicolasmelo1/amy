import "./exceptions.js";
import { showBrief } from "./operations/show-brief.js";
import { briefSections } from "./operations/brief-sections.js";
import { writeBrief } from "./operations/write-brief.js";
import { checkBrief } from "./operations/check-brief.js";

export const brief = [
  showBrief,
  briefSections,
  writeBrief,
  checkBrief,
];
