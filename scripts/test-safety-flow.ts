import mineflayer from 'mineflayer';
import pathfinderPkg from 'mineflayer-pathfinder';
const { pathfinder } = pathfinderPkg;
import { performAutoEat, fleeFromHostiles } from '../src/tools/safety-tools.js';

const host = process.env.MINECRAFT_HOST || 'CIAHITLIST.aternos.me';
const port = process.env.MINECRAFT_PORT ? Number(process.env.MINECRAFT_PORT) : 62112;
const username = process.env.MINECRAFT_USERNAME || 'AntigravityBot';

console.log(`Connecting safety verification bot to ${host}:${port}...`);
const bot = mineflayer.createBot({ host, port, username, plugins: { pathfinder } });

bot.once('spawn', async () => {
  console.log(`Bot spawned at (${Math.round(bot.entity.position.x)}, ${Math.round(bot.entity.position.y)}, ${Math.round(bot.entity.position.z)})`);
  console.log(`Gamemode: ${bot.game?.gameMode}, Health: ${bot.health}/20, Food: ${bot.food}/20`);
  
  // Test auto-eat
  console.log(`Testing auto-eat logic...`);
  const ate = await performAutoEat(bot);
  console.log(`Auto-eat executed: ${ate}`);

  // Test flee logic
  console.log(`Testing flee threat assessment...`);
  const fleeResult = await fleeFromHostiles(bot, 16);
  console.log(`Flee result:`, fleeResult);

  console.log(`Safety suite live verification complete!`);
  bot.chat('AntigravityBot safety watchdog active: panic-flee, auto-eat, and night shelter ready.');
  
  await new Promise(r => setTimeout(r, 1000));
  bot.quit();
});
