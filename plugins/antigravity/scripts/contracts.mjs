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
  for (const tool of definitions) {
    const fullName = "mcp_" + pluginName + "_" + serverName + "_" + tool.name;
    assert.ok(fullName.length <= 64, fullName + " exceeds Antigravity's 64-character tool name limit");
  }
}
