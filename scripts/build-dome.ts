import mineflayer from 'mineflayer';
import pathfinderPkg from 'mineflayer-pathfinder';
const { pathfinder } = pathfinderPkg;
import { BuildManager, BuildBlock } from '../src/tools/build-tools.js';

const host = process.env.MINECRAFT_HOST || 'CIAHITLIST.aternos.me';
const port = process.env.MINECRAFT_PORT ? Number(process.env.MINECRAFT_PORT) : 62112;
const username = process.env.MINECRAFT_USERNAME || 'AntigravityBot';

console.log(`Connecting to ${host}:${port} as ${username}...`);

const bot = mineflayer.createBot({
  host,
  port,
  username,
  plugins: { pathfinder }
});

bot.on('kicked', (reason) => {
  console.error(`Kicked from server: ${reason}`);
});

bot.on('error', (err) => {
  console.error(`Bot error: ${err.message}`);
});

bot.once('spawn', async () => {
  console.log(`Bot spawned successfully at (${Math.round(bot.entity.position.x)}, ${Math.round(bot.entity.position.y)}, ${Math.round(bot.entity.position.z)})!`);
  
  // Request creative mode
  bot.chat("/gamemode creative");
  bot.chat("AntigravityBot online! Building dome...");

  // Wait for chunks to load and creative mode to sync
  await new Promise(r => setTimeout(r, 3000));

  const pos = bot.entity.position.floored();
  const radius = 6;
  const centerX = pos.x + 8;
  const centerZ = pos.z + 8;
  const baseY = pos.y;

  console.log(`Designing dome with radius ${radius} centered at (${centerX}, ${baseY}, ${centerZ})...`);

  // Generate hemisphere dome blocks
  const blocks: BuildBlock[] = [];

  // Floor layer (smooth quartz or oak planks)
  for (let dx = -radius; dx <= radius; dx++) {
    for (let dz = -radius; dz <= radius; dz++) {
      if (dx * dx + dz * dz <= radius * radius) {
        blocks.push({
          x: centerX + dx,
          y: baseY,
          z: centerZ + dz,
          blockType: 'smooth_quartz'
        });
      }
    }
  }

  // Dome shell (glass dome with sea lantern ring / crown)
  for (let dy = 1; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        const distSq = dx * dx + dy * dy + dz * dz;
        const outer = radius * radius;
        const inner = (radius - 1) * (radius - 1);

        if (distSq <= outer && distSq >= inner) {
          // Add accent lanterns at apex or equator
          let blockType = 'glass';
          if (dy === radius || (dy === 1 && (dx * dx + dz * dz >= (radius - 1) * (radius - 1)))) {
            blockType = 'sea_lantern';
          } else if (dy % 2 === 0 && (dx === 0 || dz === 0)) {
            blockType = 'smooth_quartz';
          }

          blocks.push({
            x: centerX + dx,
            y: baseY + dy,
            z: centerZ + dz,
            blockType
          });
        }
      }
    }
  }

  console.log(`Generated ${blocks.length} blocks for dome. Initializing batch builder...`);

  const manager = new BuildManager();
  const task = manager.createBuild(blocks, { autoSort: true });

  console.log(`Build ID: ${task.id}`);
  console.log(`Materials breakdown:`, task.materials);
  console.log(`Starting construction loop...`);

  await manager.startBuildLoop(bot, task);

  console.log(`Build finished! Status: ${task.status}`);
  console.log(`Placed: ${task.placedBlocks}, Skipped: ${task.skippedBlocks}, Failed: ${task.failedBlocks}`);
  bot.chat(`Dome construction complete! Placed ${task.placedBlocks} blocks.`);
});
