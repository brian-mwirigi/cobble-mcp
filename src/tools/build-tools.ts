import { z } from "zod";
import mineflayer from 'mineflayer';
import pathfinderPkg from 'mineflayer-pathfinder';
const { goals } = pathfinderPkg;
import { Vec3 } from 'vec3';
import minecraftData from 'minecraft-data';
import { ToolFactory } from '../tool-factory.js';
import { log } from '../logger.js';

export interface BuildBlock {
  x: number;
  y: number;
  z: number;
  blockType: string;
}

export type BuildStatusType = 'queued' | 'in_progress' | 'completed' | 'cancelled' | 'failed';

export interface BuildTask {
  id: string;
  status: BuildStatusType;
  totalBlocks: number;
  placedBlocks: number;
  failedBlocks: number;
  skippedBlocks: number;
  currentBlock: BuildBlock | null;
  currentBlockIndex: number;
  errors: string[];
  startTime: number;
  endTime: number | null;
  materials: Record<string, number>;
  bounds: {
    min: { x: number; y: number; z: number };
    max: { x: number; y: number; z: number };
  };
  blocks: BuildBlock[];
}

interface FaceOption {
  direction: string;
  vector: Vec3;
}

export class BuildManager {
  private builds = new Map<string, BuildTask>();
  private activeBuildId: string | null = null;
  private cancelFlags = new Map<string, boolean>();

  public createBuild(
    rawBlocks: BuildBlock[],
    options: { autoSort?: boolean; origin?: { x: number; y: number; z: number } } = {}
  ): BuildTask {
    const { autoSort = true, origin } = options;
    const buildId = `build_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

    // Apply origin offset if specified
    const blocks: BuildBlock[] = rawBlocks.map(b => {
      const x = Math.round(origin ? b.x + origin.x : b.x);
      const y = Math.round(origin ? b.y + origin.y : b.y);
      const z = Math.round(origin ? b.z + origin.z : b.z);
      // Clean block type name (remove minecraft: prefix if present)
      const blockType = b.blockType.startsWith('minecraft:') ? b.blockType.slice(10) : b.blockType;
      return { x, y, z, blockType };
    });

    if (autoSort) {
      // Sort bottom-to-top (Y ascending), then by distance/coordinate
      blocks.sort((a, b) => {
        if (a.y !== b.y) return a.y - b.y;
        if (a.z !== b.z) return a.z - b.z;
        return a.x - b.x;
      });
    }

    // Compute bounding box & material totals
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    const materials: Record<string, number> = {};

    for (const b of blocks) {
      if (b.x < minX) minX = b.x;
      if (b.y < minY) minY = b.y;
      if (b.z < minZ) minZ = b.z;
      if (b.x > maxX) maxX = b.x;
      if (b.y > maxY) maxY = b.y;
      if (b.z > maxZ) maxZ = b.z;
      materials[b.blockType] = (materials[b.blockType] || 0) + 1;
    }

    const task: BuildTask = {
      id: buildId,
      status: 'queued',
      totalBlocks: blocks.length,
      placedBlocks: 0,
      failedBlocks: 0,
      skippedBlocks: 0,
      currentBlock: null,
      currentBlockIndex: 0,
      errors: [],
      startTime: Date.now(),
      endTime: null,
      materials,
      bounds: {
        min: { x: minX, y: minY, z: minZ },
        max: { x: maxX, y: maxY, z: maxZ }
      },
      blocks
    };

    this.builds.set(buildId, task);
    this.activeBuildId = buildId;
    this.cancelFlags.set(buildId, false);

    return task;
  }

  public getTask(buildId?: string): BuildTask | undefined {
    if (buildId) {
      return this.builds.get(buildId);
    }
    if (this.activeBuildId) {
      return this.builds.get(this.activeBuildId);
    }
    return undefined;
  }

  public cancelBuild(buildId?: string): boolean {
    const targetId = buildId || this.activeBuildId;
    if (!targetId) return false;

    const task = this.builds.get(targetId);
    if (!task) return false;

    if (task.status === 'in_progress' || task.status === 'queued') {
      this.cancelFlags.set(targetId, true);
      task.status = 'cancelled';
      task.endTime = Date.now();
      log('info', `Build ${targetId} cancelled by request`);
      return true;
    }

    return false;
  }

  public async startBuildLoop(bot: mineflayer.Bot, task: BuildTask): Promise<void> {
    task.status = 'in_progress';
    log('info', `Starting background build ${task.id} (${task.totalBlocks} blocks)`);

    const possibleFaces: FaceOption[] = [
      { direction: 'down', vector: new Vec3(0, -1, 0) },
      { direction: 'north', vector: new Vec3(0, 0, -1) },
      { direction: 'south', vector: new Vec3(0, 0, 1) },
      { direction: 'east', vector: new Vec3(1, 0, 0) },
      { direction: 'west', vector: new Vec3(-1, 0, 0) },
      { direction: 'up', vector: new Vec3(0, 1, 0) }
    ];

    const isAirOrFluid = (name?: string) => {
      if (!name) return true;
      return name === 'air' || name === 'cave_air' || name === 'void_air' || name === 'water' || name === 'lava';
    };

    const isReplaceable = (name?: string) => {
      if (!name) return true;
      return isAirOrFluid(name) || name.includes('grass') || name.includes('fern') || name.includes('flower') || name.includes('snow');
    };

    try {
      for (let i = 0; i < task.blocks.length; i++) {
        if (this.cancelFlags.get(task.id)) {
          task.status = 'cancelled';
          task.endTime = Date.now();
          log('info', `Build ${task.id} stopped (cancelled)`);
          return;
        }

        const target = task.blocks[i];
        task.currentBlock = target;
        task.currentBlockIndex = i;

        const targetPos = new Vec3(target.x, target.y, target.z);
        const existingBlock = bot.blockAt(targetPos);

        // If already the correct block, skip it
        if (existingBlock && existingBlock.name === target.blockType) {
          task.skippedBlocks++;
          continue;
        }

        // If obstructed by a non-replaceable solid block
        if (existingBlock && !isReplaceable(existingBlock.name)) {
          // Attempt to dig the obstacle block if bot can dig
          if (bot.canDigBlock && bot.canDigBlock(existingBlock)) {
            try {
              if (bot.entity && bot.entity.position.distanceTo(targetPos) > 4.5) {
                if (bot.pathfinder) {
                  const goal = new goals.GoalNear(target.x, target.y, target.z, 3);
                  await bot.pathfinder.goto(goal);
                }
              }
              await bot.dig(existingBlock);
            } catch (digErr) {
              log('warn', `Could not clear obstacle at (${target.x}, ${target.y}, ${target.z}): ${digErr}`);
            }
          }
        }

        // Determine placement strategy
        const isCreative = bot.game?.gameMode === 'creative';

        // Fast path: If creative + OP, use /setblock (most reliable)
        if (isCreative) {
          try {
            const setblockCmd = `/setblock ${target.x} ${target.y} ${target.z} ${target.blockType}`;
            bot.chat(setblockCmd);
            task.placedBlocks++;
            // Small delay to avoid chat spam rate-limit
            await new Promise(resolve => setTimeout(resolve, 30));
            continue;
          } catch (cmdErr) {
            log('warn', `setblock failed at (${target.x}, ${target.y}, ${target.z}): ${cmdErr}`);
          }
        }

        // Slow path: Survival mode — equip from inventory + placeBlock
        try {
          const mcData = minecraftData(bot.version || '1.20.4');
          const itemDef = mcData.itemsByName[target.blockType] || mcData.blocksByName[target.blockType];

          if (!bot.heldItem || bot.heldItem.name !== target.blockType) {
            const item = bot.inventory?.items().find(it => it.name === target.blockType || (itemDef && it.type === itemDef.id));

            if (item) {
              await bot.equip(item, 'hand');
            } else {
              const errMsg = `Missing item in inventory: ${target.blockType} at (${target.x}, ${target.y}, ${target.z})`;
              task.errors.push(errMsg);
              task.failedBlocks++;
              log('warn', errMsg);
              continue;
            }
          }
        } catch (equipErr) {
          log('warn', `Equip warning for ${target.blockType}: ${equipErr}`);
        }

        // Find reference block for placeBlock
        let placed = false;
        for (const face of possibleFaces) {
          const refPos = targetPos.plus(face.vector);
          const refBlock = bot.blockAt(refPos);

          if (refBlock && !isAirOrFluid(refBlock.name)) {
            if (bot.entity) {
              const dist = bot.entity.position.distanceTo(targetPos);
              if (dist > 4.5 || (bot.canSeeBlock && !bot.canSeeBlock(refBlock))) {
                if (bot.pathfinder) {
                  try {
                    const goal = new goals.GoalNear(refPos.x, refPos.y, refPos.z, 3);
                    await bot.pathfinder.goto(goal);
                  } catch {
                    // Ignore pathfinder failure and try placing if in range
                  }
                }
              }
            }

            try {
              if (bot.lookAt) {
                await bot.lookAt(targetPos, true);
              }
              if (bot.placeBlock) {
                await bot.placeBlock(refBlock, face.vector.scaled(-1));
              }
              placed = true;
              task.placedBlocks++;
              break;
            } catch (placeErr) {
              log('warn', `Face ${face.direction} place failed at (${target.x}, ${target.y}, ${target.z}): ${placeErr}`);
            }
          }
        }

        if (!placed) {
          const failMsg = `No reference block or reach failed at (${target.x}, ${target.y}, ${target.z}) for ${target.blockType}`;
          task.errors.push(failMsg);
          task.failedBlocks++;
        }

        // Yield to event loop between placements (50ms)
        await new Promise(resolve => setTimeout(resolve, 50));
      }

      task.status = task.failedBlocks === task.totalBlocks ? 'failed' : 'completed';
      task.endTime = Date.now();
      log('info', `Build ${task.id} finished: ${task.placedBlocks} placed, ${task.skippedBlocks} skipped, ${task.failedBlocks} failed`);
    } catch (err) {
      task.status = 'failed';
      task.endTime = Date.now();
      const errMsg = `Build ${task.id} encountered error: ${err instanceof Error ? err.message : String(err)}`;
      task.errors.push(errMsg);
      log('error', errMsg);
    }
  }
}

export function registerBuildTools(factory: ToolFactory, getBot: () => mineflayer.Bot): void {
  const buildManager = new BuildManager();

  const handleBuild = async ({
    blocks,
    autoSort = true,
    origin
  }: {
    blocks: BuildBlock[];
    autoSort?: boolean;
    origin?: { x: number; y: number; z: number };
  }) => {
    if (!blocks || blocks.length === 0) {
      return factory.createErrorResponse("The blocks list cannot be empty.");
    }

    const bot = getBot();
    const task = buildManager.createBuild(blocks, { autoSort, origin });

    // Launch background loop without awaiting so MCP response returns immediately
    setImmediate(() => {
      buildManager.startBuildLoop(bot, task).catch(err => {
        log('error', `Unhandled background build error: ${err}`);
      });
    });

    const materialSummary = Object.entries(task.materials)
      .map(([mat, count]) => `${mat}: ${count}`)
      .join(', ');

    const boundsSummary = `(${task.bounds.min.x}, ${task.bounds.min.y}, ${task.bounds.min.z}) to (${task.bounds.max.x}, ${task.bounds.max.y}, ${task.bounds.max.z})`;

    const response = `
Build task started successfully!
- Build ID: ${task.id}
- Total blocks: ${task.totalBlocks}
- Bounding Box: ${boundsSummary}
- Materials required: ${materialSummary}

The build is running in the background. Use \`build-status\` (with buildId "${task.id}") to monitor progress.
`.trim();

    return factory.createResponse(response);
  };

  const handleStatus = async ({ buildId }: { buildId?: string }) => {
    const task = buildManager.getTask(buildId);
    if (!task) {
      return factory.createResponse("No active or previous build task found. Start one using `build`.");
    }

    const elapsedSec = Math.round(((task.endTime || Date.now()) - task.startTime) / 1000);
    const progressPct = task.totalBlocks > 0 
      ? Math.round(((task.placedBlocks + task.skippedBlocks) / task.totalBlocks) * 100) 
      : 0;

    let estimateText = "";
    if (task.status === 'in_progress' && (task.placedBlocks + task.skippedBlocks) > 0) {
      const remaining = task.totalBlocks - (task.placedBlocks + task.skippedBlocks);
      const avgMsPerBlock = (Date.now() - task.startTime) / (task.placedBlocks + task.skippedBlocks);
      const estRemainingSec = Math.round((remaining * avgMsPerBlock) / 1000);
      estimateText = `\n- Est. time remaining: ~${estRemainingSec}s`;
    }

    const recentErrors = task.errors.length > 0
      ? `\n- Warnings/Errors (${task.errors.length}):\n  ${task.errors.slice(-3).join('\n  ')}`
      : "";

    const currentBlockText = task.currentBlock
      ? `\n- Current block: ${task.currentBlock.blockType} at (${task.currentBlock.x}, ${task.currentBlock.y}, ${task.currentBlock.z}) [${task.currentBlockIndex + 1}/${task.totalBlocks}]`
      : "";

    const response = `
Build Status [${task.id}]:
- Status: ${task.status.toUpperCase()}
- Progress: ${task.placedBlocks + task.skippedBlocks}/${task.totalBlocks} blocks (${progressPct}%)
  • Placed: ${task.placedBlocks}
  • Skipped (already placed): ${task.skippedBlocks}
  • Failed: ${task.failedBlocks}${currentBlockText}
- Elapsed time: ${elapsedSec}s${estimateText}${recentErrors}
`.trim();

    return factory.createResponse(response);
  };

  const handleCancel = async ({ buildId }: { buildId?: string }) => {
    const cancelled = buildManager.cancelBuild(buildId);
    const bot = getBot();
    if (bot && bot.pathfinder) {
      try {
        bot.pathfinder.stop();
      } catch {
        // Ignore stop error
      }
    }

    if (cancelled) {
      return factory.createResponse(`Build ${buildId || 'active'} cancelled successfully.`);
    } else {
      return factory.createResponse(`No running build found to cancel.`);
    }
  };

  const blockSchema = z.object({
    x: z.coerce.number().describe("X coordinate"),
    y: z.coerce.number().describe("Y coordinate"),
    z: z.coerce.number().describe("Z coordinate"),
    blockType: z.string().describe("Block name (e.g. oak_planks, stone, glass)")
  });

  // Register primary tools
  factory.registerTool(
    "build",
    "Execute a batch build plan. Takes a full list of blocks and places them in a background worker server-side. Returns immediately with a build ID to check progress.",
    {
      blocks: z.array(blockSchema).describe("List of blocks to place"),
      autoSort: z.boolean().optional().describe("Whether to sort blocks bottom-up (Y ascending) so foundations are built first (default: true)"),
      origin: z.object({
        x: z.coerce.number(),
        y: z.coerce.number(),
        z: z.coerce.number()
      }).optional().describe("Optional (x,y,z) origin offset added to all block coordinates")
    },
    handleBuild
  );

  factory.registerTool(
    "build-status",
    "Check the status and progress of an ongoing or completed batch build.",
    {
      buildId: z.string().optional().describe("ID of the build to check (defaults to the most recent build)")
    },
    handleStatus
  );

  factory.registerTool(
    "cancel-build",
    "Cancel the currently active batch build.",
    {
      buildId: z.string().optional().describe("ID of the build to cancel (defaults to active build)")
    },
    handleCancel
  );

  // Aliases for mc_ naming compatibility
  factory.registerTool(
    "mc_build",
    "Alias for build: Execute a batch build plan asynchronously.",
    {
      blocks: z.array(blockSchema).describe("List of blocks to place"),
      autoSort: z.boolean().optional().describe("Whether to sort blocks bottom-up (default: true)"),
      origin: z.object({
        x: z.coerce.number(),
        y: z.coerce.number(),
        z: z.coerce.number()
      }).optional().describe("Optional origin offset")
    },
    handleBuild
  );

  factory.registerTool(
    "mc_build_status",
    "Alias for build-status: Check the status and progress of a batch build.",
    {
      buildId: z.string().optional().describe("ID of the build to check")
    },
    handleStatus
  );
}
