import type { Tool } from '../tool.js';
import { ToolRegistry } from '../registry.js';
import { readFileTool } from './read_file.js';
import { writeFileTool } from './write_file.js';
import { deleteFileTool } from './delete_file.js';
import { listDirTool } from './list_dir.js';
import { runCommandTool } from './run_command.js';
import { searchContextTool } from './search_context.js';

export {
  readFileTool,
  writeFileTool,
  deleteFileTool,
  listDirTool,
  runCommandTool,
  searchContextTool,
};

/** All built-in tools, in a stable order. */
export const builtinTools: Tool[] = [
  readFileTool,
  writeFileTool,
  deleteFileTool,
  listDirTool,
  runCommandTool,
  searchContextTool,
];

/** A fresh registry pre-loaded with every built-in tool. */
export function createBuiltinRegistry(): ToolRegistry {
  return new ToolRegistry(builtinTools);
}
