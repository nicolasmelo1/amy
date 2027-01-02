import "./exceptions.js";
import { addPlugin } from "./operations/add-plugin.js";
import { listPlugins } from "./operations/list-plugins.js";

export const plugins = [
  addPlugin,
  listPlugins,
];
