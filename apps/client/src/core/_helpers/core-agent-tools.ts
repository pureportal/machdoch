/**
 * The tools most tasks need. Local models get only these; other models get the
 * rest on request.
 */
export const CORE_AGENT_TOOLS: ReadonlySet<string> = new Set([
  "search_chat_history",
  "read_chat_history",
  "search_memory",
  "remember_session_memory",
  "remember_workspace_memory",
  "remember_global_memory",
  "read_managed_skill",
  "list_directory",
  "read_file",
  "search_workspace",
  "create_file",
  "replace_in_file",
  "get_git_status",
  "get_git_diff_summary",
  "run_shell_command",
  "start_detached_command",
  "fetch_url",
  "search_web",
  "mcp_search_tools",
  "mcp_inspect_tool",
  "mcp_call_readonly_tool",
  "mcp_call_tool",
]);
