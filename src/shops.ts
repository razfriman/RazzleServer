// Give shop lists to placed NPCs that have none, from server SQL dumps.
//
//   pnpm shops [CACHE_FOLDER] SHOPS.sql SHOPITEMS.sql [ONLY_IDS...]
//
// Reads shops (shop, NPC) and shopitems (shop, item, price, pitch, position)
// rows, as numbers only, as Cosmic and HeavenMS ship them. Only shops keyed to
// their NPC's own ID are taken: servers add custom shops under other IDs.
// Items the client lacks, and NPCs already selling or storing, are left alone.
// Pass NPC IDs to fill only those.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

interface Offer {
  MapleId: number;
  Price: number;
}
interface Npc {
  MapleId: number;
  ShopItems: Offer[];
  StorageCost?: number;
}

export function readShops(shops: string, items: string) {
  const owners = new Map<number, number>();
  for (const m of shops.matchAll(/\((\d+),\s*(\d+)\)/g)) owners.set(Number(m[1]), Number(m[2]));
  const out = new Map<number, (Offer & { at: number })[]>();
  for (const m of items.matchAll(/\((\d+),\s*(\d+),\s*(\d+),\s*(\d+),\s*(\d+)\)/g)) {
    const [shop, item, price, , at] = m.slice(1).map(Number) as number[];
    const npc = owners.get(shop!);
    if (npc !== shop) continue;
    const list = out.get(npc!) ?? [];
    list.push({ MapleId: item!, Price: price!, at: at! });
    out.set(npc!, list);
  }
  return new Map(
    [...out].map(([npc, list]) => [
      npc,
      list.sort((a, b) => a.at - b.at).map(({ MapleId, Price }) => ({ MapleId, Price })),
    ]),
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  const folder = args[0] && !args[0].endsWith('.sql') ? args.shift()! : 'Data/DataCache';
  const [shopsFile, itemsFile, ...only] = args;
  if (!shopsFile || !itemsFile) {
    console.error('Usage: pnpm shops [CACHE_FOLDER] SHOPS.sql SHOPITEMS.sql [NPC_ID ...]');
    process.exitCode = 1;
  } else {
    const path = join(folder, 'Npcs.cache');
    const npcs = JSON.parse(readFileSync(path, 'utf8')) as { Data: Record<string, Npc> };
    const items = JSON.parse(readFileSync(join(folder, 'Items.cache'), 'utf8')).Data as Record<
      string,
      unknown
    >;
    const maps = JSON.parse(readFileSync(join(folder, 'Maps.cache'), 'utf8')).Data as Record<
      string,
      { Npcs?: { MapleId: number }[] }
    >;
    const placed = new Set(Object.values(maps).flatMap((m) => (m.Npcs ?? []).map((n) => n.MapleId)));
    const wanted = only.length ? new Set(only.map(Number)) : undefined;
    const filled: number[] = [];
    for (const [id, offers] of readShops(
      readFileSync(shopsFile, 'utf8'),
      readFileSync(itemsFile, 'utf8'),
    )) {
      const npc = npcs.Data[id];
      if (!npc || !placed.has(id) || npc.ShopItems.length || npc.StorageCost) continue;
      if (wanted && !wanted.has(id)) continue;
      const kept = offers.filter((o) => o.MapleId in items && o.Price > 0);
      if (!kept.length) continue;
      npc.ShopItems = kept;
      filled.push(id);
    }
    writeFileSync(path, JSON.stringify(npcs));
    console.info(`Gave shops to ${filled.length} NPCs: ${filled.join(' ')}`);
  }
}
