import { z } from "zod";
import type { Bot } from 'mineflayer';
import pathfinderPkg from 'mineflayer-pathfinder';
const { goals } = pathfinderPkg;
import minecraftData from 'minecraft-data';
import { Vec3 } from 'vec3';
import { ToolFactory } from '../tool-factory.js';
import { log } from '../logger.js';
import { equipBestWeapon, autoEquipArmor } from './combat-tools.js';

const FOOD_PRIORITY = [
  'golden_carrot',
  'enchanted_golden_apple',
  'golden_apple',
  'cooked_beef',
  'cooked_porkchop',
  'cooked_mutton',
  'cooked_salmon',
  'cooked_chicken',
  'baked_potato',
  'bread',
  'cooked_cod',
  'apple',
  'carrot',
  'sweet_berries',
  'melon_slice',
  'cookie'
];

/**
 * Eat food from inventory to keep health & saturation up
 */
export async function performAutoEat(bot: Bot): Promise<boolean> {
  if (!bot.inventory) return false;
  const items = bot.inventory.items();

  let foodItem: ReturnType<typeof bot.inventory.items>[number] | undefined = undefined;
  for (const foodName of FOOD_PRIORITY) {
    foodItem = items.find(it => it.name === foodName);
    if (foodItem) break;
  }

  if (!foodItem) {
    const mcData = minecraftData(bot.version || '1.20.4');
    foodItem = items.find(it => {
      const itemDef = mcData.itemsByName[it.name];
      return itemDef && (itemDef as { food?: unknown }).food;
    });
  }

  if (!foodItem) return false;

  try {
    await bot.equip(foodItem, 'hand');
    await bot.consume();
    log('info', `Auto-ate ${foodItem.name}. Health: ${bot.health}/20, Food: ${bot.food}/20`);
    return true;
  } catch (err) {
    log('warn', `Auto-eat warning: ${err}`);
    return false;
  }
}

/**
 * Sprint away from nearby hostile mobs
 */
export async function fleeFromHostiles(bot: Bot, maxDistance = 24): Promise<{ fled: boolean; threatName?: string }> {
  if (!bot.entity) return { fled: false };

  const hostileTypes = ['zombie', 'skeleton', 'spider', 'creeper', 'enderman', 'witch', 'slime', 'drowned', 'husk', 'phantom'];
  const botPos = bot.entity.position;

  // Find nearest hostile entity within threat radius
  const threat = bot.nearestEntity(e => {
    if (!e || e.type === 'player' || e.name === 'iron_golem' || e.name === 'villager') return false;
    const dist = botPos.distanceTo(e.position);
    if (dist > 16) return false;
    const eName = (e.name || '').toLowerCase();
    return hostileTypes.some(h => eName.includes(h));
  });

  if (!threat) {
    return { fled: false };
  }

  const threatName = threat.name || threat.type;
  log('warn', `Threat detected (${threatName} at ${Math.round(botPos.distanceTo(threat.position))}m). Fleeing to safety!`);

  // Equip best weapon for defense
  await autoEquipArmor(bot);
  await equipBestWeapon(bot);

  // Vector pointing directly away from threat
  const awayVec = botPos.minus(threat.position).normalize();
  const escapeTarget = botPos.plus(awayVec.scaled(maxDistance)).floored();

  if (bot.pathfinder) {
    try {
      bot.setControlState('sprint', true);
      const goal = new goals.GoalNear(escapeTarget.x, escapeTarget.y, escapeTarget.z, 2);
      await bot.pathfinder.goto(goal);
    } catch {
      // ignore pathfinder escape timeout
    } finally {
      bot.setControlState('sprint', false);
    }
  }

  // Attempt auto-eat to heal
  if (bot.food < 20 || bot.health < 18) {
    await performAutoEat(bot);
  }

  return { fled: true, threatName };
}

/**
 * Setup proactive background safety monitors (auto-eat & panic threshold)
 */
export function setupSafetyWatchdog(bot: Bot): void {
  let isChecking = false;

  const checkVitals = async () => {
    if (isChecking) return;
    isChecking = true;
    try {
      // 1. Panic/Flee Check (Health <= 7)
      if (bot.health !== undefined && bot.health <= 7) {
        await fleeFromHostiles(bot, 20);
      }

      // 2. Proactive Auto-Eat Check (Food <= 14 or (Health < 18 and Food < 20))
      if ((bot.food !== undefined && bot.food <= 14) || ((bot.health ?? 20) < 18 && (bot.food ?? 20) < 20)) {
        await performAutoEat(bot);
      }
    } catch (err) {
      log('warn', `Safety watchdog error: ${err}`);
    } finally {
      isChecking = false;
    }
  };

  bot.on('health', checkVitals);
}

export function registerSafetyTools(factory: ToolFactory, getBot: () => Bot): void {
  factory.registerTool(
    "flee-threats",
    "Emergency command to disengage, sprint away from nearby hostile mobs, and consume food to heal",
    {
      escapeDistance: z.coerce.number().int().positive().default(20).describe("Distance to sprint away from threat")
    },
    async ({ escapeDistance = 20 }) => {
      const bot = getBot();
      const result = await fleeFromHostiles(bot, escapeDistance);
      if (result.fled) {
        return factory.createResponse(`Fled from ${result.threatName} to safe distance. Health: ${bot.health}/20, Food: ${bot.food}/20.`);
      }
      return factory.createResponse(`No immediate hostile threats nearby within 16 blocks.`);
    }
  );

  factory.registerTool(
    "sleep-or-shelter",
    "Survive the night: attempts to sleep in a bed to skip night; falls back to digging an emergency safety shelter if no bed is available",
    {},
    async () => {
      const bot = getBot();
      const isNightOrStorm = (bot.time?.timeOfDay !== undefined && bot.time.timeOfDay >= 12541) || bot.isRaining;

      if (!isNightOrStorm) {
        return factory.createResponse(`It is currently daytime and clear weather. Bed/shelter is only needed at night (timeOfDay: ${bot.time?.timeOfDay ?? 0}).`);
      }

      // Step 1: Check for nearby existing bed
      const mcData = minecraftData(bot.version || '1.20.4');
      const bedBlockTypes = Object.keys(mcData.blocksByName).filter(b => b.endsWith('_bed')).map(b => mcData.blocksByName[b].id);

      const nearbyBedPos = bot.findBlock({
        matching: bedBlockTypes,
        maxDistance: 16
      });

      if (nearbyBedPos) {
        try {
          if (bot.pathfinder) {
            await bot.pathfinder.goto(new goals.GoalNear(nearbyBedPos.position.x, nearbyBedPos.position.y, nearbyBedPos.position.z, 2));
          }
          await bot.sleep(nearbyBedPos);
          return factory.createResponse(`Sleeping in bed at (${nearbyBedPos.position.x}, ${nearbyBedPos.position.y}, ${nearbyBedPos.position.z}). Night skipped!`);
        } catch (sleepErr) {
          log('warn', `Could not sleep in nearby bed: ${sleepErr}`);
        }
      }

      // Step 2: Check if bed item is in inventory and place it
      const bedItem = bot.inventory?.items().find(it => it.name.endsWith('_bed'));
      if (bedItem) {
        try {
          const botPos = bot.entity.position.floored();
          const placePos = botPos.offset(1, 0, 0);
          const supportBlock = bot.blockAt(placePos.offset(0, -1, 0));

          if (supportBlock && supportBlock.name !== 'air') {
            await bot.equip(bedItem, 'hand');
            await bot.placeBlock(supportBlock, new Vec3(0, 1, 0));
            const placedBed = bot.blockAt(placePos);
            if (placedBed && placedBed.name.endsWith('_bed')) {
              await bot.sleep(placedBed);
              return factory.createResponse(`Placed bed from inventory and went to sleep. Night skipped!`);
            }
          }
        } catch (placeBedErr) {
          log('warn', `Could not place and sleep in bed: ${placeBedErr}`);
        }
      }

      // Step 3: Fallback Emergency Dig-in Shelter
      log('info', `No bed available. Digging 2-block emergency shelter to safely idle through the night...`);
      const botPos = bot.entity.position.floored();
      const below1 = bot.blockAt(botPos.offset(0, -1, 0));
      const below2 = bot.blockAt(botPos.offset(0, -2, 0));

      if (below1 && bot.canDigBlock(below1) && below2 && bot.canDigBlock(below2)) {
        try {
          await bot.dig(below1);
          await bot.dig(below2);
          return factory.createResponse(`Dug emergency 2-block shelter at (${botPos.x}, ${botPos.y - 2}, ${botPos.z}) to safely survive the night until dawn.`);
        } catch (digErr) {
          log('warn', `Shelter dig error: ${digErr}`);
        }
      }

      return factory.createResponse(`Emergency night routine completed. Staying on high alert.`);
    }
  );
}
