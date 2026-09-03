import { z } from "zod";
import type { Bot } from 'mineflayer';
import pathfinderPkg from 'mineflayer-pathfinder';
const { goals } = pathfinderPkg;
import minecraftData from 'minecraft-data';
import { ToolFactory } from '../tool-factory.js';
import { log } from '../logger.js';
import { collectNearbyDrops } from './gather-tools.js';

// List of known food items ranked by food/saturation value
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
 * Auto-equip best weapon from inventory
 */
export async function equipBestWeapon(bot: Bot): Promise<void> {
  if (!bot.inventory) return;
  const items = bot.inventory.items();

  // Weapon rankings
  const weaponRanks = [
    'netherite_sword',
    'diamond_sword',
    'iron_sword',
    'stone_sword',
    'golden_sword',
    'wooden_sword',
    'netherite_axe',
    'diamond_axe',
    'iron_axe',
    'stone_axe'
  ];

  for (const w of weaponRanks) {
    const item = items.find(it => it.name === w);
    if (item) {
      try {
        await bot.equip(item, 'hand');
        return;
      } catch {
        // ignore
      }
    }
  }
}

/**
 * Auto-equip best armor from inventory
 */
export async function autoEquipArmor(bot: Bot): Promise<void> {
  if (!bot.inventory) return;
  const items = bot.inventory.items();

  const armorTiers = ['netherite', 'diamond', 'iron', 'chainmail', 'golden', 'leather'];
  const slots: Array<{ dest: 'head' | 'torso' | 'legs' | 'feet'; type: string }> = [
    { dest: 'head', type: 'helmet' },
    { dest: 'torso', type: 'chestplate' },
    { dest: 'legs', type: 'leggings' },
    { dest: 'feet', type: 'boots' }
  ];

  for (const slot of slots) {
    for (const tier of armorTiers) {
      const pieceName = `${tier}_${slot.type}`;
      const item = items.find(it => it.name === pieceName);
      if (item) {
        try {
          await bot.equip(item, slot.dest);
          break;
        } catch {
          // ignore
        }
      }
    }
  }
}

export function registerCombatTools(factory: ToolFactory, getBot: () => Bot): void {
  factory.registerTool(
    "attack-entity",
    "Engage, attack, and defeat a specific mob or animal (e.g. zombie, skeleton, creeper, cow, sheep, pig) and collect its drops",
    {
      nameOrType: z.string().default("hostile").describe("Name or category of entity to attack (e.g. 'zombie', 'skeleton', 'creeper', 'cow', 'sheep', 'pig', 'hostile')"),
      maxDistance: z.coerce.number().int().positive().default(24).describe("Max search distance for target")
    },
    async ({ nameOrType = "hostile", maxDistance = 24 }) => {
      const bot = getBot();
      const targetQuery = nameOrType.trim().toLowerCase();

      // Equip weapons and armor
      await autoEquipArmor(bot);
      await equipBestWeapon(bot);

      const hostileMobs = [
        'ender_dragon', 'dragon', 'enderman', 'wither', 'warden', 'elder_guardian', 'guardian',
        'zombie', 'skeleton', 'spider', 'creeper', 'witch', 'slime', 'magma_cube',
        'drowned', 'husk', 'phantom', 'pillager', 'vindicator', 'evoker', 'ravager',
        'piglin', 'piglin_brute', 'hoglin', 'zombified_piglin', 'blaze', 'ghast',
        'wither_skeleton', 'shulker', 'silverfish', 'endermite', 'cave_spider', 'stray', 'breeze', 'bogged'
      ];

      // Find matching entity
      const target = bot.nearestEntity(e => {
        if (!e || (e.type === 'player' && (e as { username?: string }).username === bot.username)) return false;
        const dist = bot.entity.position.distanceTo(e.position);
        if (dist > maxDistance) return false;

        const eName = (e.name || (e as { username?: string }).username || '').toLowerCase();
        if (targetQuery === 'hostile') {
          return hostileMobs.some(m => eName.includes(m)) || e.type === 'mob';
        }
        return eName.includes(targetQuery);
      });

      if (!target) {
        return factory.createResponse(`No entity matching '${nameOrType}' found within ${maxDistance} blocks.`);
      }

      const entityName = target.name || target.type;
      log('info', `Attacking ${entityName} at (${Math.round(target.position.x)}, ${Math.round(target.position.y)}, ${Math.round(target.position.z)})...`);

      // Combat loop
      const startTime = Date.now();
      const maxCombatDuration = 25000; // 25s timeout

      while (Date.now() - startTime < maxCombatDuration) {
        // Check if entity is dead or gone
        if (!target.isValid || (target as { health?: number }).health === 0) {
          break;
        }

        const dist = bot.entity.position.distanceTo(target.position);
        const isDragon = (target.name || target.type || '').toLowerCase().includes('dragon');
        const maxReach = isDragon ? 10.0 : 4.0;

        // In creative mode or for flying bosses, fly directly to target
        if (bot.game?.gameMode === 'creative' && bot.creative?.flyTo && dist > 3.0) {
          try {
            await bot.creative.flyTo(target.position.offset(0, isDragon ? 1 : 0, 0));
          } catch {
            // ignore
          }
        } else if (dist > 3.2 && bot.pathfinder) {
          try {
            const followGoal = new goals.GoalFollow(target, 2.0);
            bot.pathfinder.setGoal(followGoal, false);
          } catch {
            // ignore
          }
        }

        // Aim and hit
        if (dist <= maxReach) {
          try {
            if (bot.lookAt) {
              await bot.lookAt(target.position.offset(0, target.height ? target.height * 0.5 : 1, 0), true);
            }
            bot.attack(target);
          } catch (atkErr) {
            log('warn', `Attack failed: ${atkErr}`);
          }
        }

        // Delay between hits
        await new Promise(r => setTimeout(r, isDragon ? 250 : 500));
      }

      // Clear pathfinder goal
      if (bot.pathfinder) {
        bot.pathfinder.setGoal(null);
      }

      // Collect dropped loot
      await new Promise(r => setTimeout(r, 300));
      const drops = await collectNearbyDrops(bot, 10);

      return factory.createResponse(`Engaged ${entityName}. Combat finished and collected ${drops} dropped item(s).`);
    }
  );

  factory.registerTool(
    "eat-food",
    "Consume food from inventory to restore hunger and health",
    {},
    async () => {
      const bot = getBot();
      const items = bot.inventory?.items() || [];

      // Find best available food in inventory
      let foodItem: ReturnType<typeof bot.inventory.items>[number] | undefined = undefined;
      for (const foodName of FOOD_PRIORITY) {
        foodItem = items.find(it => it.name === foodName);
        if (foodItem) break;
      }

      // Fallback to any food item
      if (!foodItem) {
        const mcData = minecraftData(bot.version || '1.20.4');
        foodItem = items.find(it => {
          const itemDef = mcData.itemsByName[it.name];
          return itemDef && (itemDef as { food?: unknown }).food;
        });
      }

      if (!foodItem) {
        return factory.createResponse(`No food found in inventory. Hunt animals or gather crops first.`);
      }

      try {
        await bot.equip(foodItem, 'hand');
        await bot.consume();
        return factory.createResponse(
          `Ate 1x ${foodItem.name}. Health: ${bot.health}/20, Food: ${bot.food}/20.`
        );
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        return factory.createResponse(`Failed to eat ${foodItem.name}: ${message}`);
      }
    }
  );

  factory.registerTool(
    "health-status",
    "Check current health, hunger/food level, saturation, and equipped armor",
    {},
    async () => {
      const bot = getBot();
      const health = bot.health ?? 20;
      const food = bot.food ?? 20;
      const saturation = bot.foodSaturation ?? 0;
      const gameMode = bot.game?.gameMode ?? 'survival';

      const held = bot.heldItem?.name ?? 'empty';
      const armorSlots = [
        bot.inventory?.slots[5]?.name ?? 'none', // helmet
        bot.inventory?.slots[6]?.name ?? 'none', // chestplate
        bot.inventory?.slots[7]?.name ?? 'none', // leggings
        bot.inventory?.slots[8]?.name ?? 'none'  // boots
      ];

      return factory.createResponse(
        `Vitals & Equipment Status:\n` +
        `- Gamemode: ${gameMode}\n` +
        `- Health: ${health} / 20\n` +
        `- Food: ${food} / 20 (Saturation: ${saturation})\n` +
        `- Held Item: ${held}\n` +
        `- Armor: Helmet=${armorSlots[0]}, Chest=${armorSlots[1]}, Legs=${armorSlots[2]}, Boots=${armorSlots[3]}`
      );
    }
  );
}
