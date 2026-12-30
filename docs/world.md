# World explorer and map editor

Open **World explorer** in the admin portal. Choose a world and channel, then search by map name or ID or jump to an occupied map. Copy the URL to share a location with another administrator. Channels use the numbers shown in the game.

The schematic shows the server’s geometry even without an art archive. It refreshes every two seconds. Viewing a dormant map does not wake it. Private instances appear in the occupied list while players are present and are read-only. Each public map has a separate set of changes per channel.

- Drag to pan, scroll to zoom and select **Fit** to recenter.
- Toggle marker groups to see overlapping entities. Choose an entity from the list or click a marker. **Follow** keeps a moving entity centered. Players link to the player inspector and portals link to their destinations.
- Select a shipped NPC or spawn and choose **Move** to relocate it. An NPC's interaction radius appears as a ring. Selecting a spawn shows its base respawn interval and any countdown at the current rate.
- **Test walk** places a local test character wherever you click. Use arrows to walk and climb, Space to jump and Down + Space to drop. It uses gameplay physics including draft terrain. End the test before positioning another edit. Testing never joins the live field or grants rewards.

## Publish a change

Choose **Edit map** and a tool. Click the schematic to position an object, drag to mark a region or enter coordinates directly. The white overlay previews the change. The editor adds layers to existing maps. It does not rewrite the data cache or draw new scenery.

- Place NPCs, distribute monsters across a horizontal span and set their base respawn time. A single placement supports 20 monsters, with at most 60 additional spawn points per map. Moving a spawn replaces its monster.
- Add a one-way portal to an existing arrival label. Add another at the destination for a return route.
- Draw platforms from left to right, walls vertically, and ladders or ropes from top to bottom. Test them before publishing. A geometry change refreshes live players' movement on the field.
- Safe zones block monster hits. Restricted zones prevent players inside from damaging monsters. Neither changes other hazards or quest rules.
- Choose map music from the catalogue or place a reactor by template ID when a compatible archive is installed. Audio and reactor graphics require the corresponding assets.

Choose **Temporary** for a change that lasts until restart, **Scheduled** for a local start and end time, or **Permanent** for a change retained until reversed. Scheduled monster spawns can be used for timed encounters. Enter a reason, review the preview and scope, then confirm. A stale draft is rejected if another administrator published a change or a schedule started or ended. Reopen the editor before retrying.

**Published changes** lists layers and reasons. **Reverse** removes only the chosen layer and asks for a reason. Already collected drops, rewards and character progress remain. Audit entries record publications and reversals. Durable changes and schedules are stored alongside the world saves in SQLite. They survive field eviction and are included in regular backups. Unavailable templates are marked disabled after a restart so administrators can restore the missing content or reverse the layer.
