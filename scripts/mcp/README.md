# Image2World MCP server

This optional local MCP server lets an MCP client inspect worlds, review
existing navigation checks, and export a world for Blender. It uses stdio and
does not expose arbitrary shell execution or filesystem access.

## Install

```powershell
python -m venv scripts/mcp/.venv
scripts/mcp/.venv/Scripts/python -m pip install -r scripts/mcp/requirements.txt
```

Replace `C:/path/to/image2world` with the absolute path of your checkout.
Add this local stdio server to the MCP client configuration.

```json
{
  "mcpServers": {
    "image2world": {
      "command": "C:/path/to/image2world/scripts/mcp/.venv/Scripts/python.exe",
      "args": ["C:/path/to/image2world/scripts/mcp/server.py"]
    }
  }
}
```

The server provides `list_worlds`, `inspect_world`,
`assess_navigation_quality`, and `export_for_blender`.

`assess_navigation_quality` checks the map files already present under
`public/worlds/<slug>/export`. It does not rebuild them. `export_for_blender`
creates a Z-up USDZ bundle with collision geometry, placed mesh objects, and
physics metadata. The project currently writes its background Gaussian splat as
an OpenUSD prim that Blender cannot import, so this export omits the splat.
The browser viewer remains the route for inspecting Gaussian splats.

The MCP connection is local to the machine. World assets remain local, and the
server does not accept or transmit provider API keys.
