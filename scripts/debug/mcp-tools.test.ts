import { expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
// @ts-expect-error The published plugin has no declarations for its tool registry.
import { registerAllTools } from "tauri-plugin-mcp-server/build/tools/index.js";

// The plugin declares Zod 3. Our Zod 4 override must preserve the arguments
// the SDK advertises to clients, including which ones are mandatory.
test("MCP clients receive the full tool argument schemas", async () => {
  const server = new McpServer({ name: "chatpane", version: "1" });
  registerAllTools(server);
  const client = new Client({ name: "test", version: "1" });
  const [serverEnd, clientEnd] = InMemoryTransport.createLinkedPair();
  try {
    await Promise.all([server.connect(serverEnd), client.connect(clientEnd)]);
    const { tools } = await client.listTools();
    const argumentsByTool = Object.fromEntries(
      tools.map(({ name, inputSchema }) => {
        const required = new Set(inputSchema.required);
        const args = Object.keys(inputSchema.properties ?? {})
          .sort()
          .map((key) => (required.has(key) ? key : `${key}?`));
        return [name, args.join(" ")];
      }),
    );
    expect(argumentsByTool).toEqual({
      take_screenshot:
        "audience? inline? max_size_mb? max_width? output_dir? quality? window_label?",
      query_page:
        "delta? find_scope_selector? include_content? include_metadata? interactive_only? match? max_depth? max_wait_ms? mode nth? quiet_ms? scope_selector? selector_type? selector_value? should_click? timeout_secs? wait_for_stable? window_label?",
      click:
        "button? click_type? match? nth? scope_selector? selector_type? selector_value? window_label? x? y?",
      type_text:
        "delay_ms? fields? files? initial_delay_ms? selector_type? selector_value? submit_ref? text? window_label?",
      press_key: "key modifiers? repeat? selector_type? selector_value? window_label?",
      mouse_action:
        "action amount? direction? end_x? end_y? relative? to_bottom? to_ref? to_top? window_label? x? y?",
      navigate: "action delta? url? window_label?",
      execute_js: "code timeout_ms? window_label?",
      manage_storage: "action key? store url? value? window_label?",
      manage_window: "a? action b? enabled? g? height? r? scale? width? window_label? x? y?",
      wait_for: "ref? selector? state? text? timeout_ms? window_label?",
      restart_app: "delay_ms?",
      query_logs:
        "between? contains? format? head? include_markers? include_plugin? level? limit? mode? since_id? since_ms? source?",
      log_mark: "id note?",
      manage_ipc:
        "action args? command? event? kind? limit? name_contains? payload? since_id? status? timeout_ms? window_label?",
      read_text: "all? attrs? limit? max_chars? scope_selector? selector window_label?",
      inspect_element: "all? limit? selector style_props? window_label?",
      dispatch_pointer:
        "button? gesture modifiers? offset? selector_type? selector_value steps? to? window_label?",
      app_bridge: "action args? max_chars? name? timeout_ms? window_label?",
    });
    const invalid = await client.callTool({ name: "type_text", arguments: { fields: "invalid" } });
    expect(invalid.isError).toBe(true);
  } finally {
    await Promise.all([client.close(), server.close()]);
  }
});
