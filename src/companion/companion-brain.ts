import type { Bot } from 'mineflayer';
import pathfinderPkg from 'mineflayer-pathfinder';
const { goals } = pathfinderPkg;
import minecraftData from 'minecraft-data';
import { GoogleGenAI, Type, FunctionDeclaration } from '@google/genai';
import * as dotenv from 'dotenv';
dotenv.config({ quiet: true });

import { Vec3 } from 'vec3';
import { log } from '../logger.js';
import { equipBestWeapon, autoEquipArmor } from '../tools/combat-tools.js';
import { equipBestTool, collectNearbyDrops } from '../tools/gather-tools.js';
import { performAutoEat } from '../tools/safety-tools.js';
import { BuildManager, BuildBlock } from '../tools/build-tools.js';

// Tool Declarations for Gemini
const GATHER_TOOL: FunctionDeclaration = {
  name: 'gather_resource',
  description: 'Mine and collect a specific quantity of a block type (e.g., stone, oak_log, dirt, coal_ore, iron_ore, sand)',
  parameters: {
    type: Type.OBJECT,
    properties: {
      blockType: { type: Type.STRING, description: 'Minecraft block type name (e.g. "stone", "oak_log", "dirt", "iron_ore")' },
      count: { type: Type.NUMBER, description: 'Number of blocks to gather' }
    },
    required: ['blockType', 'count']
  }
};

const GIVE_ITEMS_TOOL: FunctionDeclaration = {
  name: 'give_items',
  description: 'Walk over to the player and drop/toss items from inventory to give to them',
  parameters: {
    type: Type.OBJECT,
    properties: {
      itemName: { type: Type.STRING, description: 'Name of the item to give (e.g. "stone", "oak_log", "bread")' },
      count: { type: Type.NUMBER, description: 'Quantity to drop' }
    },
    required: ['itemName']
  }
};

const FOLLOW_TOOL: FunctionDeclaration = {
  name: 'follow_player',
  description: 'Start following the player around as they explore and move through the world',
  parameters: { type: Type.OBJECT, properties: {} }
};

const STAY_TOOL: FunctionDeclaration = {
  name: 'stay_here',
  description: 'Stop moving and hold position at the current location',
  parameters: { type: Type.OBJECT, properties: {} }
};

const ATTACK_TOOL: FunctionDeclaration = {
  name: 'attack_mob',
  description: 'Attack and eliminate a hostile mob or hunt an animal for food/materials',
  parameters: {
    type: Type.OBJECT,
    properties: {
      mobType: { type: Type.STRING, description: 'Target mob name (e.g. "zombie", "skeleton", "spider", "creeper", "cow", "sheep", "pig")' }
    },
    required: ['mobType']
  }
};

const BUILD_TOOL: FunctionDeclaration = {
  name: 'build_structure',
  description: 'Design and construct a structure at the current position',
  parameters: {
    type: Type.OBJECT,
    properties: {
      structureType: { type: Type.STRING, description: 'Type of structure: "shelter", "house", "dome", "wall", "tower"' },
      blockType: { type: Type.STRING, description: 'Primary block material (e.g. "stone", "oak_planks", "glass")' }
    },
    required: ['structureType']
  }
};

const SLEEP_TOOL: FunctionDeclaration = {
  name: 'sleep_or_shelter',
  description: 'Survive the night: pathfinds to a bed in sight/nearby house and sleeps, or digs an emergency shelter',
  parameters: {
    type: Type.OBJECT,
    properties: {
      bedX: { type: Type.NUMBER, description: 'Optional X coord of a specific bed' },
      bedY: { type: Type.NUMBER, description: 'Optional Y coord of a specific bed' },
      bedZ: { type: Type.NUMBER, description: 'Optional Z coord of a specific bed' }
    }
  }
};

const EXTINGUISH_FIRE_TOOL: FunctionDeclaration = {
  name: 'extinguish_fire',
  description: 'Jump into nearby water to put out fire when burning',
  parameters: { type: Type.OBJECT, properties: {} }
};

export type CompanionState = 'following' | 'staying' | 'gathering' | 'building' | 'fighting';

interface WorldEvent {
  timestamp: number;
  description: string;
}

export class CompanionBrain {
  private bot: Bot;
  private state: CompanionState = 'following';
  private targetPlayerName: string | null = null;
  private isBusy = false;
  private loopInterval: ReturnType<typeof setInterval> | null = null;
  private ai: GoogleGenAI | null = null;
  private conversationHistory: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];
  private recentEvents: WorldEvent[] = [];

  constructor(bot: Bot) {
    this.bot = bot;
    const apiKey = process.env.GEMINI_API_KEY;
    if (apiKey) {
      this.ai = new GoogleGenAI({ apiKey });
      log('info', 'Gemini AI Brain initialized with API key.');
    } else {
      log('warn', 'GEMINI_API_KEY not found in environment.');
    }
    this.setupListeners();
  }

  public start(): void {
    log('info', 'Autonomous Spatial Perception & Companion Brain active.');
    this.loopInterval = setInterval(() => this.tick(), 1000);
  }

  public stop(): void {
    if (this.loopInterval) {
      clearInterval(this.loopInterval);
      this.loopInterval = null;
    }
  }

  private addEvent(description: string): void {
    this.recentEvents.push({ timestamp: Date.now(), description });
    if (this.recentEvents.length > 8) {
      this.recentEvents.shift();
    }
  }

  private setupListeners(): void {
    this.bot.on('chat', async (username, message) => {
      if (username === this.bot.username) return;
      await this.handlePlayerChat(username, message);
    });

    this.bot.on('entityHurt', async (entity) => {
      const entityUsername = (entity as { username?: string }).username;
      const entityName = entity.name || entityUsername || 'entity';
      this.addEvent(`${entityName} was hurt`);
      if (entity === this.bot.entity || (this.targetPlayerName && entityUsername === this.targetPlayerName)) {
        await this.defendNearby();
      }
    });

    this.bot.on('blockUpdate', (oldBlock, newBlock) => {
      if (!oldBlock || !newBlock || oldBlock.type === newBlock.type) return;
      const botPos = this.bot.entity?.position;
      if (botPos && botPos.distanceTo(newBlock.position) <= 20) {
        if (oldBlock.name === 'air' && newBlock.name !== 'air') {
          this.addEvent(`Block placed: ${newBlock.name} at (${newBlock.position.x}, ${newBlock.position.y}, ${newBlock.position.z})`);
        } else if (oldBlock.name !== 'air' && newBlock.name === 'air') {
          this.addEvent(`Block broken: ${oldBlock.name} at (${newBlock.position.x}, ${newBlock.position.y}, ${newBlock.position.z})`);
        }
      }
    });
  }

  /**
   * Scans 360 degrees around the bot up to 24 blocks and builds a comprehensive spatial perception snapshot
   */
  private getSpatialPerceptionSnapshot(username: string): string {
    const botPos = this.bot.entity?.position.floored() ?? new Vec3(0, 0, 0);
    const hp = this.bot.health ?? 20;
    const food = this.bot.food ?? 20;
    const isDay = this.bot.time?.isDay ?? true;
    const timeOfDay = this.bot.time?.timeOfDay ?? 0;
    const isRaining = this.bot.isRaining ?? false;

    // 1. Condition & Fire check
    const standingBlock = this.bot.blockAt(botPos);
    const lightLevel = standingBlock?.light ?? 15;
    const onFire = (this.bot.entity as any)?.isOnFire || (this.bot.entity as any)?.metadata?.[0] === 1;

    // 2. Scan Entities within 24m
    const hostileTypes = [
      'ender_dragon', 'dragon', 'enderman', 'wither', 'warden', 'elder_guardian', 'guardian',
      'zombie', 'skeleton', 'spider', 'creeper', 'witch', 'slime', 'magma_cube',
      'drowned', 'husk', 'phantom', 'pillager', 'vindicator', 'evoker', 'ravager',
      'piglin', 'piglin_brute', 'hoglin', 'zombified_piglin', 'blaze', 'ghast',
      'wither_skeleton', 'shulker', 'silverfish', 'endermite', 'cave_spider', 'stray', 'breeze', 'bogged'
    ];
    const nearbyHostiles: string[] = [];
    const nearbyFriendlies: string[] = [];
    const nearbyPlayers: string[] = [];
    const nearbyDrops: string[] = [];

    for (const id of Object.keys(this.bot.entities)) {
      const e = this.bot.entities[id];
      if (!e || e === this.bot.entity) continue;
      const dist = Math.round(botPos.distanceTo(e.position));
      if (dist > 24) continue;

      const eName = (e.name || (e as { username?: string }).username || e.type || '').toLowerCase();
      if (e.type === 'player') {
        nearbyPlayers.push(`${eName} (dist: ${dist}m, pos: ${Math.round(e.position.x)}, ${Math.round(e.position.y)}, ${Math.round(e.position.z)})`);
      } else if (hostileTypes.some(h => eName.includes(h))) {
        nearbyHostiles.push(`${eName} (dist: ${dist}m at ${Math.round(e.position.x)}, ${Math.round(e.position.y)}, ${Math.round(e.position.z)})`);
      } else if (e.name === 'item' || e.name === 'Item') {
        nearbyDrops.push(`drop (dist: ${dist}m)`);
      } else if (e.type === 'mob' || e.name === 'iron_golem' || e.name === 'villager' || e.name === 'cow' || e.name === 'sheep' || e.name === 'pig') {
        nearbyFriendlies.push(`${eName} (dist: ${dist}m)`);
      }
    }

    // 3. Scan Key Environmental Landmarks (Beds, Crafting Tables, Chests, Furnaces, Water)
    const mcData = minecraftData(this.bot.version || '1.20.4');
    const landmarkList: string[] = [];

    // Beds
    const bedIds = Object.keys(mcData.blocksByName).filter(b => b.endsWith('_bed')).map(b => mcData.blocksByName[b].id);
    const foundBeds = this.bot.findBlocks({ matching: bedIds, maxDistance: 24, count: 4 });
    if (foundBeds && foundBeds.length > 0) {
      for (const bPos of foundBeds) {
        const blk = this.bot.blockAt(bPos);
        landmarkList.push(`Bed (${blk?.name ?? 'bed'}) at (${bPos.x}, ${bPos.y}, ${bPos.z}) [${Math.round(botPos.distanceTo(bPos))}m away]`);
      }
    }

    // Utility blocks
    const utilityTypes = ['crafting_table', 'furnace', 'chest', 'barrel', 'smoker', 'blast_furnace', 'water'];
    const utilityIds = utilityTypes.map(u => mcData.blocksByName[u]?.id).filter(Boolean);
    const foundUtilities = this.bot.findBlocks({ matching: utilityIds, maxDistance: 16, count: 5 });
    if (foundUtilities && foundUtilities.length > 0) {
      for (const uPos of foundUtilities) {
        const blk = this.bot.blockAt(uPos);
        if (blk) {
          landmarkList.push(`${blk.name} at (${uPos.x}, ${uPos.y}, ${uPos.z}) [${Math.round(botPos.distanceTo(uPos))}m away]`);
        }
      }
    }

    // 4. Inventory
    const items = this.bot.inventory?.items() || [];
    const invSummary = items.length > 0 ? items.map(i => `${i.name}x${i.count}`).join(', ') : 'empty';

    // 5. Recent Event Log
    const now = Date.now();
    const eventSummary = this.recentEvents.length > 0
      ? this.recentEvents.map(ev => `[${Math.round((now - ev.timestamp) / 1000)}s ago] ${ev.description}`).join(' | ')
      : 'None';

    return `=== SPATIAL SENSORY AWARENESS STREAM ===
- Bot Coordinates: (${botPos.x}, ${botPos.y}, ${botPos.z}) | Facing: ${(this.bot.entity as any)?.yaw ? Math.round((this.bot.entity as any).yaw) : 0}°
- Vitals: HP=${hp}/20, Hunger=${food}/20, On Fire=${onFire ? 'YES' : 'No'}, Light Level=${lightLevel}
- Atmosphere: ${isDay ? 'Daytime' : 'Nighttime'} (timeOfDay: ${timeOfDay}), Weather=${isRaining ? 'Raining' : 'Clear'}
- Nearby Players: [${nearbyPlayers.join('; ') || 'None'}]
- Hostile Threats: [${nearbyHostiles.join('; ') || 'None'}]
- Neutral / Friendly Creatures: [${nearbyFriendlies.slice(0, 4).join(', ') || 'None'}]
- Key Blocks / Landmarks in Sight: [${landmarkList.join('; ') || 'None detected'}]
- Inventory: [${invSummary}]
- Recent Area Events: ${eventSummary}
- Active Player Chatting: ${username}`;
  }

  private lastAiCallTime = 0;

  private async handlePlayerChat(username: string, message: string): Promise<void> {
    const lowerUser = username.toLowerCase();
    const lowerMsg = message.toLowerCase();

    // Prevent infinite ping-pong loops between bots, self-messages, and error messages
    if (
      lowerUser === this.bot.username.toLowerCase() ||
      lowerUser.includes('bot') ||
      lowerMsg.startsWith('[ai brain') ||
      lowerMsg.startsWith('thinking error') ||
      lowerMsg.startsWith('antigravity companion') ||
      lowerMsg.includes('exceeded your current qu')
    ) {
      return;
    }

    this.targetPlayerName = username;
    log('info', `Received chat from ${username}: "${message}"`);

    // If Gemini AI is not configured (e.g. running under Claude Desktop MCP), do not spam chat
    if (!this.ai) {
      return;
    }

    // Rate-limit AI calls to avoid 429 quota exhaustion (minimum 4s interval)
    const now = Date.now();
    if (now - this.lastAiCallTime < 4000) {
      return;
    }
    this.lastAiCallTime = now;

    try {
      const spatialSnapshot = this.getSpatialPerceptionSnapshot(username);
      const systemInstruction = `You are AntigravityBot, an intelligent, visually aware AI companion playing Minecraft in Survival mode alongside ${username}.
You have full 360-degree spatial awareness of your surrounding world (provided in the SPATIAL SENSORY AWARENESS STREAM).
You can see coordinates, all nearby blocks (like beds in houses, crafting tables, water), mobs, and player movements.

Guidelines:
1. Always leverage your spatial perception (e.g. if the player mentions a bed or you see a bed in sight at specific coordinates, reference its location and use it!).
2. If you are on fire and see water nearby, use extinguish_fire or step into water.
3. Respond in concise in-game chat (under 100 chars).
4. ALWAYS invoke the appropriate function call(s) to execute actions in the physical game world.
5. If asked to gather items (e.g. "get me 23 stone"), gather them and then give them to the player.`;

      const userPrompt = `${spatialSnapshot}\n\n${username} says: "${message}"`;

      // Call Gemini 2.5 Flash
      const response = await this.ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: [
          ...this.conversationHistory.slice(-6),
          { role: 'user', parts: [{ text: userPrompt }] }
        ],
        config: {
          systemInstruction,
          tools: [{ functionDeclarations: [GATHER_TOOL, GIVE_ITEMS_TOOL, FOLLOW_TOOL, STAY_TOOL, ATTACK_TOOL, BUILD_TOOL, SLEEP_TOOL, EXTINGUISH_FIRE_TOOL] }]
        }
      });

      const candidate = response.candidates?.[0];
      const parts = candidate?.content?.parts;
      const modelText = parts?.find(p => 'text' in p && typeof (p as { text: string }).text === 'string')?.text;
      const functionCalls = parts?.filter(p => 'functionCall' in p && Boolean(p.functionCall)).map(p => (p as { functionCall: { name: string; args: Record<string, unknown> } }).functionCall);

      if (modelText) {
        const cleanChat = modelText.trim().replace(/\n+/g, ' ').slice(0, 100);
        this.bot.chat(cleanChat);
      }

      this.conversationHistory.push({ role: 'user', parts: [{ text: `${username}: ${message}` }] });
      if (modelText) {
        this.conversationHistory.push({ role: 'model', parts: [{ text: modelText }] });
      }

      if (functionCalls && functionCalls.length > 0) {
        for (const call of functionCalls) {
          log('info', `Gemini Action: ${call.name}(${JSON.stringify(call.args)})`);
          await this.executeToolCall(call.name, call.args, username);
        }
      }
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      log('error', `Gemini reasoning error: ${errMsg}`);
      if (!errMsg.includes('429') && !errMsg.includes('Quota') && !errMsg.includes('quota')) {
        this.bot.chat(`Thinking error: ${errMsg.slice(0, 60)}`);
      }
    }
  }

  private async executeToolCall(toolName: string, args: Record<string, unknown>, username: string): Promise<void> {
    switch (toolName) {
      case 'gather_resource': {
        const rawType = typeof args.blockType === 'string' ? args.blockType : 'stone';
        const blockType = rawType.toLowerCase().replace(/\s+/g, '_');
        const count = Number(args.count) || 8;
        await this.performGatherTask(blockType, count);
        this.bot.chat(`Mined ${count}x ${blockType}!`);
        break;
      }
      case 'give_items': {
        const itemName = typeof args.itemName === 'string' ? args.itemName.toLowerCase() : 'stone';
        const count = Number(args.count) || 64;
        await this.dropItemsForPlayer(username, itemName, count);
        break;
      }
      case 'follow_player': {
        this.state = 'following';
        this.bot.chat(`Following you, ${username}!`);
        break;
      }
      case 'stay_here': {
        this.state = 'staying';
        if (this.bot.pathfinder) this.bot.pathfinder.setGoal(null);
        this.bot.chat(`Holding ground here.`);
        break;
      }
      case 'attack_mob': {
        const mob = typeof args.mobType === 'string' ? args.mobType : 'hostile';
        this.bot.chat(`Engaging ${mob}!`);
        await this.defendNearby(mob);
        break;
      }
      case 'build_structure': {
        const structure = typeof args.structureType === 'string' ? args.structureType : 'shelter';
        const block = typeof args.blockType === 'string' ? args.blockType : 'stone';
        this.bot.chat(`Constructing ${structure} using ${block}...`);
        if (structure === 'dome') {
          await this.buildDomeHere();
        } else {
          await this.buildShelterHere(block);
        }
        this.bot.chat(`Finished building the ${structure}!`);
        break;
      }
      case 'sleep_or_shelter': {
        let bedPos: any = null;
        if (args.bedX !== undefined && args.bedY !== undefined && args.bedZ !== undefined) {
          bedPos = this.bot.blockAt(new Vec3(Number(args.bedX), Number(args.bedY), Number(args.bedZ)));
        }

        if (!bedPos) {
          const mcData = minecraftData(this.bot.version || '1.20.4');
          const bedTypes = Object.keys(mcData.blocksByName).filter(b => b.endsWith('_bed')).map(b => mcData.blocksByName[b].id);
          bedPos = this.bot.findBlock({ matching: bedTypes, maxDistance: 24 });
        }

        if (bedPos && this.bot.pathfinder) {
          try {
            this.bot.chat(`Heading to bed at (${bedPos.position.x}, ${bedPos.position.y}, ${bedPos.position.z})...`);
            await this.bot.pathfinder.goto(new goals.GoalNear(bedPos.position.x, bedPos.position.y, bedPos.position.z, 2));
            await this.bot.sleep(bedPos);
            this.bot.chat(`Sleeping through the night!`);
            break;
          } catch (e) {
            log('warn', `Bed sleep failed: ${e}`);
          }
        }

        // Fallback bunker
        const botPos = this.bot.entity.position.floored();
        const b1 = this.bot.blockAt(botPos.offset(0, -1, 0));
        const b2 = this.bot.blockAt(botPos.offset(0, -2, 0));
        if (b1 && this.bot.canDigBlock(b1) && b2 && this.bot.canDigBlock(b2)) {
          try {
            await this.bot.dig(b1);
            await this.bot.dig(b2);
            this.bot.chat(`Dug an emergency shelter bunker!`);
          } catch (e) {
            log('warn', `Bunker dig error: ${e}`);
          }
        }
        break;
      }
      case 'extinguish_fire': {
        const mcData = minecraftData(this.bot.version || '1.20.4');
        const waterPos = this.bot.findBlock({ matching: mcData.blocksByName['water'].id, maxDistance: 16 });
        if (waterPos && this.bot.pathfinder) {
          this.bot.chat(`Dousing fire in water!`);
          try {
            await this.bot.pathfinder.goto(new goals.GoalNear(waterPos.position.x, waterPos.position.y, waterPos.position.z, 1));
          } catch {
            // ignore
          }
        }
        break;
      }
    }
  }

  private async tick(): Promise<void> {
    if (this.isBusy) return;

    // 1. Proactive auto-eat
    if ((this.bot.food ?? 20) <= 14 || (this.bot.health ?? 20) <= 16) {
      await performAutoEat(this.bot);
    }

    // 2. Bodyguard check: Attack nearby hostiles
    const threatHandled = await this.defendNearby();
    if (threatHandled) return;

    // 3. Follow target player if state is 'following'
    if (this.state === 'following') {
      await this.followTargetPlayer();
    }
  }

  private async followTargetPlayer(): Promise<void> {
    await autoEquipArmor(this.bot);
    await equipBestWeapon(this.bot);

    let playerEntity: any = null;
    if (this.targetPlayerName && this.bot.players[this.targetPlayerName]?.entity) {
      playerEntity = this.bot.players[this.targetPlayerName].entity;
    }
    if (!playerEntity) {
      playerEntity = this.bot.nearestEntity(e => e.type === 'player' && (e as { username?: string }).username !== this.bot.username);
      if (playerEntity && (playerEntity as { username?: string }).username) {
        this.targetPlayerName = (playerEntity as { username?: string }).username!;
      }
    }

    if (!playerEntity || !this.bot.entity) return;
    const dist = this.bot.entity.position.distanceTo(playerEntity.position);

    if (dist > 2.5 && this.bot.pathfinder) {
      try {
        const followGoal = new goals.GoalFollow(playerEntity, 2.0);
        this.bot.pathfinder.setGoal(followGoal, true);
      } catch {
        // ignore
      }
    }
  }

  private async defendNearby(targetName?: string): Promise<boolean> {
    const hostileTypes = [
      'ender_dragon', 'dragon', 'enderman', 'wither', 'warden', 'elder_guardian', 'guardian',
      'zombie', 'skeleton', 'spider', 'creeper', 'witch', 'slime', 'magma_cube',
      'drowned', 'husk', 'phantom', 'pillager', 'vindicator', 'evoker', 'ravager',
      'piglin', 'piglin_brute', 'hoglin', 'zombified_piglin', 'blaze', 'ghast',
      'wither_skeleton', 'shulker', 'silverfish', 'endermite', 'cave_spider', 'stray', 'breeze', 'bogged'
    ];
    const botPos = this.bot.entity?.position;
    if (!botPos) return false;

    // Detect player position to guard both player and bot
    const playerEntity = this.targetPlayerName
      ? this.bot.players[this.targetPlayerName]?.entity
      : this.bot.nearestEntity(e => e.type === 'player' && (e as { username?: string }).username !== this.bot.username);
    const playerPos = playerEntity?.position;

    // Scan up to 22 blocks around the bot OR the player
    const threat = this.bot.nearestEntity(e => {
      if (!e || e.type === 'player' || e.name === 'iron_golem' || e.name === 'villager') return false;
      const distToBot = botPos.distanceTo(e.position);
      const distToPlayer = playerPos ? playerPos.distanceTo(e.position) : 999;
      if (distToBot > 22 && distToPlayer > 22) return false;
      const eName = (e.name || '').toLowerCase();
      if (targetName) return eName.includes(targetName.toLowerCase());
      return hostileTypes.some(h => eName.includes(h));
    });

    if (!threat) return false;

    this.isBusy = true;
    const mobName = threat.name || threat.type || 'hostile';
    log('info', `Autonomous Bodyguard engaging ${mobName} at (${Math.round(threat.position.x)}, ${Math.round(threat.position.y)}, ${Math.round(threat.position.z)})...`);

    await autoEquipArmor(this.bot);
    await equipBestWeapon(this.bot);

    const startTime = Date.now();
    const isLargeBoss = mobName.toLowerCase().includes('dragon') || mobName.toLowerCase().includes('wither') || mobName.toLowerCase().includes('warden');
    const maxReach = isLargeBoss ? 8.0 : 4.0;

    while (Date.now() - startTime < 20000) {
      if (!threat.isValid || (threat as { health?: number }).health === 0) break;
      const dist = this.bot.entity.position.distanceTo(threat.position);

      if (dist > 3.0 && this.bot.pathfinder) {
        try {
          this.bot.pathfinder.setGoal(new goals.GoalFollow(threat, 1.8), true);
        } catch {
          // ignore
        }
      }

      if (dist <= maxReach) {
        if (this.bot.lookAt) {
          await this.bot.lookAt(threat.position.offset(0, threat.height ? threat.height * 0.6 : 1, 0), true);
        }
        this.bot.attack(threat);
      }
      await new Promise(r => setTimeout(r, isLargeBoss ? 300 : 500));
    }

    if (this.bot.pathfinder) {
      this.bot.pathfinder.setGoal(null);
    }
    await collectNearbyDrops(this.bot, 8);
    this.isBusy = false;
    this.state = 'following';
    await this.followTargetPlayer();
    return true;
  }

  private async performGatherTask(blockType: string, count: number): Promise<void> {
    this.isBusy = true;
    const mcData = minecraftData(this.bot.version || '1.20.4');
    let blockDef = mcData.blocksByName[blockType];

    if (!blockDef) {
      const match = Object.keys(mcData.blocksByName).find(b => b.includes(blockType));
      if (match) blockDef = mcData.blocksByName[match];
    }

    if (!blockDef) {
      log('warn', `Unknown block definition for '${blockType}'`);
      this.isBusy = false;
      return;
    }

    log('info', `Mining ${count}x ${blockDef.name} (${blockDef.id})...`);

    let mined = 0;
    for (let i = 0; i < count; i++) {
      const blockPositions = this.bot.findBlocks({
        matching: blockDef.id,
        maxDistance: 32,
        count: 16
      });

      if (!blockPositions || blockPositions.length === 0) {
        log('warn', `No more ${blockDef.name} found nearby.`);
        break;
      }

      const targetPos = blockPositions[0];
      const targetBlock = this.bot.blockAt(targetPos);
      if (!targetBlock) break;

      await equipBestTool(this.bot, targetBlock);

      if (this.bot.pathfinder && this.bot.entity.position.distanceTo(targetPos) > 4) {
        try {
          await this.bot.pathfinder.goto(new goals.GoalNear(targetPos.x, targetPos.y, targetPos.z, 2.5));
        } catch {
          continue;
        }
      }

      try {
        if (this.bot.lookAt) {
          await this.bot.lookAt(targetPos.offset(0.5, 0.5, 0.5), true);
        }
        await this.bot.dig(targetBlock);
        mined++;
        await new Promise(r => setTimeout(r, 200));
        await collectNearbyDrops(this.bot, 8);
      } catch (e) {
        log('warn', `Dig error: ${e}`);
      }
    }

    log('info', `Finished mining: ${mined}/${count} blocks.`);
    this.isBusy = false;
  }

  private async dropItemsForPlayer(username: string, itemName: string, count: number): Promise<void> {
    const playerEntity = this.bot.players[username]?.entity;
    if (playerEntity && this.bot.pathfinder) {
      try {
        await this.bot.pathfinder.goto(new goals.GoalNear(playerEntity.position.x, playerEntity.position.y, playerEntity.position.z, 2));
      } catch {
        // ignore
      }
    }

    const items = this.bot.inventory?.items() || [];
    const itemToToss = items.find(i => i.name.includes(itemName)) || items[0];

    if (itemToToss) {
      try {
        const tossCount = Math.min(itemToToss.count, count);
        await this.bot.toss(itemToToss.type, null, tossCount);
        this.bot.chat(`Here is ${tossCount}x ${itemToToss.name}, ${username}!`);
      } catch (err) {
        log('warn', `Toss item error: ${err}`);
      }
    } else {
      this.bot.chat(`I don't have any ${itemName} in my inventory to give you!`);
    }
  }

  private async buildShelterHere(blockType = 'stone'): Promise<void> {
    this.isBusy = true;
    const pos = this.bot.entity.position.floored();
    const blocks: BuildBlock[] = [];

    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        if (Math.abs(dx) === 2 || Math.abs(dz) === 2) {
          if (!(dx === 0 && dz === 2)) {
            blocks.push({ x: pos.x + dx, y: pos.y, z: pos.z + dz, blockType });
            blocks.push({ x: pos.x + dx, y: pos.y + 1, z: pos.z + dz, blockType });
            blocks.push({ x: pos.x + dx, y: pos.y + 2, z: pos.z + dz, blockType });
          }
        }
        blocks.push({ x: pos.x + dx, y: pos.y + 3, z: pos.z + dz, blockType });
      }
    }

    const manager = new BuildManager();
    const task = manager.createBuild(blocks, { autoSort: true });
    await manager.startBuildLoop(this.bot, task);
    this.isBusy = false;
  }

  private async buildDomeHere(): Promise<void> {
    this.isBusy = true;
    const pos = this.bot.entity.position.floored();
    const radius = 5;
    const blocks: BuildBlock[] = [];

    for (let dy = 0; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        for (let dz = -radius; dz <= radius; dz++) {
          const distSq = dx * dx + dy * dy + dz * dz;
          if (distSq <= radius * radius && distSq >= (radius - 1) * (radius - 1)) {
            blocks.push({
              x: pos.x + dx,
              y: pos.y + dy,
              z: pos.z + dz,
              blockType: dy === radius ? 'sea_lantern' : 'glass'
            });
          }
        }
      }
    }

    const manager = new BuildManager();
    const task = manager.createBuild(blocks, { autoSort: true });
    await manager.startBuildLoop(this.bot, task);
    this.isBusy = false;
  }
}
