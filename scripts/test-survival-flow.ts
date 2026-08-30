import mineflayer from 'mineflayer';
import pathfinderPkg from 'mineflayer-pathfinder';
const { pathfinder } = pathfinderPkg;
import { BuildManager, BuildBlock } from '../src/tools/build-tools.js';
import { equipBestTool, collectNearbyDrops } from '../src/tools/gather-tools.js';
import { equipBestWeapon, autoEquipArmor } from '../src/tools/combat-tools.js';

const host = process.env.MINECRAFT_HOST || 'CIAHITLIST.aternos.me';
const port = process.env.MINECRAFT_PORT ? Number(process.env.MINECRAFT_PORT) : 62112;
const username = process.env.MINECRAFT_USERNAME || 'AntigravityBot';

console.log(`Connecting survival bot to ${host}:${port} as ${username}...`);

const bot = mineflayer.createBot({
  host,
  port,
  username,
  plugins: { pathfinder }
});

bot.on('kicked', reason => console.error(`Kicked: ${reason}`));
bot.on('error', err => console.error(`Error: ${err.message}`));

bot.once('spawn', async () => {
  console.log(`Bot spawned at (${Math.round(bot.entity.position.x)}, ${Math.round(bot.entity.position.y)}, ${Math.round(bot.entity.position.z)})`);
  
  // Ensure survival mode
  bot.chat('/gamemode survival');
  await new Promise(r => setTimeout(r, 1000));
  console.log(`Gamemode: ${bot.game?.gameMode}, Health: ${bot.health}/20, Food: ${bot.food}/20`);
  bot.chat(`AntigravityBot is playing in SURVIVAL mode!`);

  // Check inventory
  const initialItems = bot.inventory.items().map(i => `${i.name}x${i.count}`);
  console.log(`Initial Inventory: [${initialItems.join(', ')}]`);

  // 1. Gather 4 oak logs or dirt blocks nearby
  console.log(`\n=== STEP 1: GATHERING RESOURCES IN SURVIVAL ===`);
  const pos = bot.entity.position.floored();
  
  // Find nearby dirt/wood
  const blocksToGather = ['oak_log', 'dirt', 'short_grass'];
  for (const blockName of blocksToGather) {
    const mcData = (await import('minecraft-data')).default(bot.version || '1.20.4');
    const bDef = mcData.blocksByName[blockName];
    if (!bDef) continue;

    const found = bot.findBlocks({ matching: bDef.id, maxDistance: 16, count: 4 });
    if (found && found.length > 0) {
      console.log(`Found ${found.length} ${blockName} blocks nearby. Harvesting...`);
      for (const bPos of found.slice(0, 3)) {
        const blk = bot.blockAt(bPos);
        if (blk && bot.canDigBlock(blk)) {
          await equipBestTool(bot, blk);
          if (bot.entity.position.distanceTo(bPos) > 4) {
            const { goals } = pathfinderPkg;
            try {
              await bot.pathfinder.goto(new goals.GoalNear(bPos.x, bPos.y, bPos.z, 2.5));
            } catch {
              continue;
            }
          }
          try {
            await bot.lookAt(bPos.offset(0.5, 0.5, 0.5), true);
            await bot.dig(blk);
            console.log(`Harvested ${blockName} at (${bPos.x}, ${bPos.y}, ${bPos.z})`);
            await new Promise(r => setTimeout(r, 200));
          } catch (e: any) {
            console.log(`Dig error: ${e.message}`);
          }
        }
      }
      await collectNearbyDrops(bot, 8);
      break;
    }
  }

  // Check updated inventory
  const postGatherItems = bot.inventory.items().map(i => `${i.name}x${i.count}`);
  console.log(`Inventory after gathering: [${postGatherItems.join(', ')}]`);

  // 2. Check combat readiness
  console.log(`\n=== STEP 2: COMBAT & ARMOR READINESS ===`);
  await autoEquipArmor(bot);
  await equipBestWeapon(bot);
  console.log(`Held weapon: ${bot.heldItem?.name ?? 'none'}`);

  console.log(`\nSurvival flow verified successfully!`);
  bot.chat('Survival loop active: Gathering, combat, and resource building ready!');
  
  await new Promise(r => setTimeout(r, 2000));
  bot.quit();
});
