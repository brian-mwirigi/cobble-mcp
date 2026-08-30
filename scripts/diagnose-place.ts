import mineflayer from 'mineflayer';
import minecraftData from 'minecraft-data';
import { Vec3 } from 'vec3';

const host = process.env.MINECRAFT_HOST || 'CIAHITLIST.aternos.me';
const port = process.env.MINECRAFT_PORT ? Number(process.env.MINECRAFT_PORT) : 62112;
const username = process.env.MINECRAFT_USERNAME || 'AntigravityBot';

const bot = mineflayer.createBot({ host, port, username });

bot.once('spawn', async () => {
  console.log('Spawned. Gamemode:', bot.game?.gameMode);
  
  // Switch to creative
  bot.chat('/gamemode creative');
  
  // Wait for chunks to load
  console.log('Waiting 3s for chunks...');
  await new Promise(r => setTimeout(r, 3000));
  
  console.log('Gamemode now:', bot.game?.gameMode);
  
  // Check ground
  const pos = bot.entity.position.floored();
  console.log('Bot at:', pos);
  
  // Scan for solid blocks around
  for (let dy = -2; dy <= 1; dy++) {
    const checkPos = pos.offset(0, dy, 0);
    const b = bot.blockAt(checkPos);
    console.log(`  y=${checkPos.y}: ${b?.name ?? 'null'} (stateId: ${b?.stateId})`);
  }
  
  // Method 1: Use creative.setInventorySlot then placeBlock
  const mcData = minecraftData(bot.version);
  const prismarineItemPkg: any = (await import('prismarine-item')).default;
  const Item = prismarineItemPkg(bot.version);
  const stoneDef = mcData.itemsByName['stone'];
  const stoneItem = new Item(stoneDef.id, 64);
  
  console.log('\n--- Method 1: creative.setInventorySlot + placeBlock ---');
  await bot.creative.setInventorySlot(36, stoneItem);
  await new Promise(r => setTimeout(r, 100));
  console.log('heldItem:', bot.heldItem?.name, 'type:', bot.heldItem?.type);
  
  const groundBlock = bot.blockAt(pos.offset(0, -1, 0));
  if (groundBlock && groundBlock.name !== 'air') {
    try {
      await bot.lookAt(pos.offset(2, 0, 0), true);
      await bot.placeBlock(groundBlock, new Vec3(1, 0, 0));
      console.log('Method 1 SUCCESS!');
    } catch (e: any) {
      console.log('Method 1 FAILED:', e.message);
    }
  } else {
    console.log('No ground block found for reference');
  }
  
  // Method 2: bot.creative.flyTo + creative.setInventorySlot
  console.log('\n--- Method 2: Use /setblock command ---');
  const cmdPos = pos.offset(3, 0, 0);
  bot.chat(`/setblock ${cmdPos.x} ${cmdPos.y} ${cmdPos.z} stone`);
  await new Promise(r => setTimeout(r, 500));
  const placed = bot.blockAt(cmdPos);
  console.log(`/setblock result at ${cmdPos}: ${placed?.name}`);
  
  console.log('\nDone!');
  bot.quit();
});
