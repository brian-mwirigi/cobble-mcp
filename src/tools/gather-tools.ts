import { z } from "zod";
import type { Bot } from 'mineflayer';
import pathfinderPkg from 'mineflayer-pathfinder';
const { goals } = pathfinderPkg;
import minecraftData from 'minecraft-data';
import { ToolFactory } from '../tool-factory.js';
import { log } from '../logger.js';

/**
 * Find the best tool in the bot's inventory for mining a specific block
 */
export async function equipBestTool(bot: Bot, block: { name: string }): Promise<void> {
  if (!bot.inventory) return;

  const items = bot.inventory.items();
  if (items.length === 0) return;

  // Let mineflayer/minecraft-data evaluate harvest tool if available
  try {
    const mcData = minecraftData(bot.version || '1.20.4');
    const blockData = mcData.blocksByName[block.name];
    if (blockData && blockData.harvestTools) {
      const toolIds = Object.keys(blockData.harvestTools).map(Number);
      const matchingTool = items.find(it => toolIds.includes(it.type));
      if (matchingTool) {
        await bot.equip(matchingTool, 'hand');
        return;
      }
    }
  } catch {
    // Fall back to name-based heuristic
  }

  // Name-based fallback heuristic
  const blockName = block.name.toLowerCase();
  let toolKeyword = '';
  if (blockName.includes('log') || blockName.includes('wood') || blockName.includes('plank')) {
    toolKeyword = '_axe';
  } else if (blockName.includes('stone') || blockName.includes('ore') || blockName.includes('cobble') || blockName.includes('deepslate') || blockName.includes('granite') || blockName.includes('diorite') || blockName.includes('andesite')) {
    toolKeyword = '_pickaxe';
  } else if (blockName.includes('dirt') || blockName.includes('sand') || blockName.includes('gravel') || blockName.includes('clay') || blockName.includes('grass')) {
    toolKeyword = '_shovel';
  }

  if (toolKeyword) {
    // Rank materials: netherite > diamond > iron > stone > golden > wooden
    const ranks = ['netherite', 'diamond', 'iron', 'stone', 'golden', 'wooden'];
    for (const mat of ranks) {
      const tool = items.find(it => it.name.includes(mat) && it.name.includes(toolKeyword));
      if (tool) {
        try {
          await bot.equip(tool, 'hand');
          return;
        } catch {
          // ignore
        }
      }
    }
    // Any matching tool
    const anyTool = items.find(it => it.name.includes(toolKeyword));
    if (anyTool) {
      try {
        await bot.equip(anyTool, 'hand');
      } catch {
        // ignore
      }
    }
  }
}

/**
 * Collect all dropped items within a given radius
 */
export async function collectNearbyDrops(bot: Bot, radius = 12): Promise<number> {
  let collected = 0;
  const maxAttempts = 10;
  let attempts = 0;

  while (attempts < maxAttempts) {
    attempts++;
    const botPos = bot.entity?.position;
    if (!botPos) break;

    // Find nearest dropped item entity
    const itemEntity = bot.nearestEntity(e => {
      if (e.name !== 'item' && e.name !== 'Item') return false;
      return botPos.distanceTo(e.position) <= radius;
    });

    if (!itemEntity) break;

    try {
      if (bot.pathfinder) {
        const goal = new goals.GoalNear(itemEntity.position.x, itemEntity.position.y, itemEntity.position.z, 0.8);
        await bot.pathfinder.goto(goal);
        await new Promise(r => setTimeout(r, 150));
        collected++;
      } else {
        break;
      }
    } catch {
      // If pathfinding fails to one drop, stop or try next
      break;
    }
  }

  return collected;
}

export function registerGatherTools(factory: ToolFactory, getBot: () => Bot): void {
  factory.registerTool(
    "gather-resource",
    "Autonomously find, mine, and collect dropped items of a specific block type (e.g. oak_log, stone, dirt, iron_ore, sand)",
    {
      blockType: z.string().describe("Type of block to gather (e.g. 'oak_log', 'stone', 'dirt', 'coal_ore', 'iron_ore')"),
      count: z.coerce.number().int().positive().default(1).describe("Target quantity to gather"),
      searchRadius: z.coerce.number().int().positive().default(32).describe("Search radius around bot")
    },
    async ({ blockType, count = 1, searchRadius = 32 }) => {
      const bot = getBot();
      const normalizedBlockType = blockType.trim().toLowerCase().replace(/\s+/g, '_');

      // Check current inventory count of this resource
      const getInvCount = () => {
        const items = bot.inventory?.items() || [];
        return items
          .filter(it => it.name === normalizedBlockType || it.name.includes(normalizedBlockType))
          .reduce((acc, it) => acc + it.count, 0);
      };

      const startCount = getInvCount();
      let gatheredCount = 0;
      let minedBlocks = 0;

      const mcData = minecraftData(bot.version || '1.20.4');
      const blockDef = mcData.blocksByName[normalizedBlockType];

      if (!blockDef) {
        return factory.createResponse(`Unknown block type '${blockType}'. Please specify a valid Minecraft block name.`);
      }

      log('info', `Gathering ${count}x ${normalizedBlockType} (current inventory: ${startCount})...`);

      for (let i = 0; i < count; i++) {
        // Find matching blocks nearby
        const blockPositions = bot.findBlocks({
          matching: blockDef.id,
          maxDistance: searchRadius,
          count: 32
        });

        if (!blockPositions || blockPositions.length === 0) {
          log('warn', `No more ${normalizedBlockType} blocks found within ${searchRadius} blocks.`);
          break;
        }

        // Sort by distance to bot
        const botPos = bot.entity.position;
        blockPositions.sort((a, b) => botPos.distanceTo(a) - botPos.distanceTo(b));

        let mined = false;
        for (const pos of blockPositions) {
          const targetBlock = bot.blockAt(pos);
          if (!targetBlock || targetBlock.type !== blockDef.id) continue;

          // Equip best tool
          await equipBestTool(bot, targetBlock);

          // Pathfind within mining reach (3 blocks)
          if (bot.pathfinder && botPos.distanceTo(pos) > 4) {
            try {
              const nearGoal = new goals.GoalNear(pos.x, pos.y, pos.z, 2.5);
              await bot.pathfinder.goto(nearGoal);
            } catch {
              continue; // Try next block if pathfinding failed
            }
          }

          // Dig block
          try {
            if (bot.lookAt) {
              await bot.lookAt(pos.offset(0.5, 0.5, 0.5), true);
            }
            if (bot.canDigBlock && !bot.canDigBlock(targetBlock)) {
              continue;
            }
            await bot.dig(targetBlock);
            minedBlocks++;
            mined = true;

            // Collect drops
            await new Promise(r => setTimeout(r, 200));
            await collectNearbyDrops(bot, 8);
            break;
          } catch (digErr) {
            log('warn', `Failed to dig block at ${pos}: ${digErr}`);
          }
        }

        if (!mined) {
          break;
        }

        // Check if we reached target gathered items
        const currentCount = getInvCount();
        gatheredCount = currentCount - startCount;
        if (gatheredCount >= count) {
          break;
        }
      }

      // Final sweep for drops
      await collectNearbyDrops(bot, 10);
      const finalCount = getInvCount();
      gatheredCount = Math.max(minedBlocks, finalCount - startCount);

      return factory.createResponse(
        `Gathered ${gatheredCount}x ${normalizedBlockType} (mined ${minedBlocks} blocks). Inventory now has ${finalCount}x ${normalizedBlockType}.`
      );
    }
  );

  factory.registerTool(
    "collect-drops",
    "Walk around and pick up all nearby dropped items on the ground",
    {
      radius: z.coerce.number().int().positive().default(16).describe("Radius to search for dropped items")
    },
    async ({ radius = 16 }) => {
      const bot = getBot();
      const collected = await collectNearbyDrops(bot, radius);
      return factory.createResponse(`Collected ${collected} dropped item cluster(s) within ${radius} blocks.`);
    }
  );
}
