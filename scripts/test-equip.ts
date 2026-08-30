import mineflayer from 'mineflayer';
import pathfinderPkg from 'mineflayer-pathfinder';
const { pathfinder } = pathfinderPkg;
import minecraftData from 'minecraft-data';

const host = process.env.MINECRAFT_HOST || 'CIAHITLIST.aternos.me';
const port = process.env.MINECRAFT_PORT ? Number(process.env.MINECRAFT_PORT) : 62112;
const username = process.env.MINECRAFT_USERNAME || 'AntigravityBot';

console.log(`Connecting test bot to ${host}:${port}...`);
const bot = mineflayer.createBot({ host, port, username, plugins: { pathfinder } });

bot.once('spawn', async () => {
  console.log(`Bot spawned. Gamemode: ${bot.game?.gameMode}`);
  bot.chat('/gamemode creative');
  await new Promise(r => setTimeout(r, 1000));
  console.log(`Gamemode after command: ${bot.game?.gameMode}`);

  const mcData = minecraftData(bot.version);
  const itemDef = mcData.itemsByName['smooth_quartz'] || mcData.blocksByName['smooth_quartz'];
  console.log(`itemDef for smooth_quartz:`, itemDef);

  if (ItemClass && itemDef) {
    const itemObj = new ItemClass(itemDef.id, 64);
    console.log(`Created itemObj:`, itemObj.name, itemObj.type, itemObj.count);
    
    bot.inventory.slots[36] = itemObj;
    (bot as any).setQuickBarSlot(0);
    await (bot as any).creative.setInventorySlot(36, itemObj);
    
    console.log(`Held item:`, bot.heldItem?.name, `(type: ${bot.heldItem?.type})`);
  }

  bot.quit();
});
