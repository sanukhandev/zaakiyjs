import assert from "node:assert/strict";

/** Validate only the opening front matter; accept LF and Windows CRLF. */
export function validateSkill(name, source) {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  assert.equal(lines[0], "---", name + ": missing opening front matter");
  const end = lines.indexOf("---", 1);
  assert.ok(end > 1, name + ": missing closing front matter");
  const fields = lines.slice(1, end);
  assert.deepEqual(fields.filter(line => /^name:/.test(line)), ["name: " + name], name + ": invalid skill name");
  assert.equal(fields.filter(line => /^description:\s+\S/.test(line)).length, 1, name + ": missing or duplicate description");
}

/** Antigravity namespaces MCP tool names and limits them to 64 characters. */
export function validateToolNames(pluginName, serverName, definitions) {
  assert.match(pluginName, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  assert.match(serverName, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  const prefix = "mcp_" + pluginName + "_" + serverName + "_";
  // Local compatibility policy: reserve at least 40 characters for tool names.
  // Antigravity strict validation warns on long prefixes even if all current tools fit.
  assert.ok(64 - prefix.length >= 40, prefix + " leaves fewer than 40 characters for tool names");
  for (const tool of definitions) {
    const fullName = prefix + tool.name;
    assert.ok(fullName.length <= 64, fullName + " exceeds Antigravity's 64-character tool name limit");
  }
}
