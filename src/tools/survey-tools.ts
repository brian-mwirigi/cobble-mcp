import { z } from "zod";
import mineflayer from 'mineflayer';
import { Vec3 } from 'vec3';
import { ToolFactory } from '../tool-factory.js';
import { log } from '../logger.js';

interface HeightmapEntry {
  x: number;
  z: number;
  height: number;
  blockType: string;
}

interface FlatArea {
  centerX: number;
  centerZ: number;
  width: number;
  depth: number;
  flatHeight: number;
  variance: number;
}

export function registerSurveyTools(factory: ToolFactory, getBot: () => mineflayer.Bot): void {
  const handleSurvey = async ({ x, z, radius = 20 }: { x: number; z: number; radius?: number }) => {
    const startTime = Date.now();
    const bot = getBot();
    
    // Clamp radius
    radius = Math.max(5, Math.min(100, radius));

    try {
      const heightmap: HeightmapEntry[] = [];
      const blockComposition: { [key: string]: number } = {};

      // Determine vertical scan range around bot position
      const botY = bot.entity?.position?.y ? Math.round(bot.entity.position.y) : 64;

      // Sample grid density: dynamically choose step size to keep total samples ~200-400
      const step = radius <= 10 ? 1 : radius <= 30 ? 2 : Math.max(3, Math.ceil(radius / 15));

      for (let dx = -radius; dx <= radius; dx += step) {
        for (let dz = -radius; dz <= radius; dz += step) {
          const scanX = x + dx;
          const scanZ = z + dz;
          
          const top = findTopBlock(bot, scanX, scanZ, botY);
          if (top) {
            heightmap.push({
              x: scanX,
              z: scanZ,
              height: top.y,
              blockType: top.name
            });

            blockComposition[top.name] = (blockComposition[top.name] || 0) + 1;
          }
        }
      }

      if (heightmap.length === 0) {
        return factory.createResponse(
          `No terrain found in survey radius ${radius} around (${x}, ?, ${z}). Try moving to different coordinates.`
        );
      }

      // Calculate statistics
      const heights = heightmap.map(h => h.height);
      const minHeight = Math.min(...heights);
      const maxHeight = Math.max(...heights);
      const avgHeight = Math.round(heights.reduce((a, b) => a + b, 0) / heights.length);

      // Detect flat areas (cluster of blocks with similar height)
      const flatAreas = detectFlatAreas(heightmap, radius);

      const scanTime = Date.now() - startTime;

      // Format response
      const composition = Object.entries(blockComposition)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([name, count]) => `${name}(${count})`)
        .join(", ");

      const flatAreaSummary = flatAreas.length > 0
        ? flatAreas
            .slice(0, 3)
            .map(area => `${area.width}×${area.depth} flat area centered at (${area.centerX}, ${area.centerZ}) y=${area.flatHeight} (variance: ${area.variance})`)
            .join("\n")
        : "No significant flat areas detected";

      const response = `
Survey complete (${scanTime}ms):
- Area: (${x}, ${z}) radius ${radius}
- Terrain height: ${minHeight} to ${maxHeight} (avg: ${avgHeight})
- Top blocks: ${composition}
- Flat areas:
${flatAreaSummary}

Use these coordinates with \`build\` or \`place-block\` to create your structure.
`.trim();
      return factory.createResponse(response);

    } catch (error) {
      log('error', `Survey failed: ${error}`);
      return factory.createResponse(`Survey failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const surveySchema = {
    x: z.coerce.number().describe("X coordinate of center"),
    z: z.coerce.number().describe("Z coordinate of center"),
    radius: z.coerce.number().min(5).max(100).optional().describe("Scan radius in blocks (default: 20, min: 5, max: 100)")
  };

  factory.registerTool(
    "survey-site",
    "Scan an area to get terrain heightmap and flat-ground detection. Use this before designing to understand what you're building on.",
    surveySchema,
    handleSurvey
  );

  // Alias for snake_case
  factory.registerTool(
    "survey_site",
    "Alias for survey-site: Scan an area to get terrain heightmap and flat-ground detection.",
    surveySchema,
    handleSurvey
  );
}

/**
 * Rapidly find the top non-air block in a given (x, z) column.
 * Uses a prioritized local window around botY followed by coarse-grained vertical scanning.
 */
function findTopBlock(bot: mineflayer.Bot, x: number, z: number, botY: number): { name: string; y: number } | null {
  const isSolid = (block: { name: string } | null | undefined) => block && block.name !== 'air' && block.name !== 'cave_air' && block.name !== 'void_air';

  // 1. Check local window (±30 blocks around bot)
  const localStart = Math.min(320, botY + 30);
  const localEnd = Math.max(-64, botY - 30);
  for (let y = localStart; y >= localEnd; y--) {
    const block = bot.blockAt(new Vec3(x, y, z));
    if (isSolid(block)) {
      return { name: block!.name, y };
    }
  }

  // 2. Coarse vertical scan across full world height in 4-block increments
  for (let y = 320; y >= -64; y -= 4) {
    const block = bot.blockAt(new Vec3(x, y, z));
    if (isSolid(block)) {
      // Pinpoint exact top in the range [y, min(320, y + 3)]
      const topBound = Math.min(320, y + 3);
      for (let fineY = topBound; fineY >= y; fineY--) {
        const fineBlock = bot.blockAt(new Vec3(x, fineY, z));
        if (isSolid(fineBlock)) {
          return { name: fineBlock!.name, y: fineY };
        }
      }
      return { name: block!.name, y };
    }
  }

  return null;
}

/**
 * Detect contiguous flat areas in the heightmap
 * Returns rectangular regions where height variance is small
 */
function detectFlatAreas(heightmap: HeightmapEntry[], scanRadius: number): FlatArea[] {
  const flatAreas: FlatArea[] = [];
  const visited = new Set<string>();

  // Group points by similar height
  const heightGroups: { [key: number]: HeightmapEntry[] } = {};
  for (const entry of heightmap) {
    const key = entry.height;
    if (!heightGroups[key]) {
      heightGroups[key] = [];
    }
    heightGroups[key].push(entry);
  }

  // For each height group, find contiguous flat areas
  for (const height of Object.keys(heightGroups).map(Number).sort((a, b) => b - a)) {
    const entries = heightGroups[height];
    
    // Only consider heights with enough samples to be a flat area
    if (entries.length < 6) continue;

    // Group entries by proximity
    for (const seed of entries) {
      const key = `${seed.x},${seed.z}`;
      if (visited.has(key)) continue;

      const cluster = floodFillFlat(seed, entries, visited, scanRadius);
      if (cluster.length >= 6) {
        const xs = cluster.map(e => e.x);
        const zs = cluster.map(e => e.z);
        const minX = Math.min(...xs);
        const maxX = Math.max(...xs);
        const minZ = Math.min(...zs);
        const maxZ = Math.max(...zs);

        const variance = Math.max(...cluster.map(e => Math.abs(e.height - height)));
        
        flatAreas.push({
          centerX: Math.round((minX + maxX) / 2),
          centerZ: Math.round((minZ + maxZ) / 2),
          width: maxX - minX + 1,
          depth: maxZ - minZ + 1,
          flatHeight: height,
          variance
        });
      }
    }
  }

  // Sort by area size and return top 5
  return flatAreas
    .sort((a, b) => (b.width * b.depth) - (a.width * a.depth))
    .slice(0, 5);
}

/**
 * Flood fill to find contiguous flat blocks
 */
function floodFillFlat(
  start: HeightmapEntry,
  allEntries: HeightmapEntry[],
  visited: Set<string>,
  _maxDistance: number
): HeightmapEntry[] {
  const cluster: HeightmapEntry[] = [];
  const queue = [start];
  const targetHeight = start.height;
  const heightTolerance = 1; // Allow 1 block variance

  while (queue.length > 0) {
    const current = queue.shift()!;
    const key = `${current.x},${current.z}`;

    if (visited.has(key)) continue;
    visited.add(key);

    if (Math.abs(current.height - targetHeight) <= heightTolerance) {
      cluster.push(current);

      // Check neighbors
      const neighbors = allEntries.filter(e => {
        const dx = Math.abs(e.x - current.x);
        const dz = Math.abs(e.z - current.z);
        const nKey = `${e.x},${e.z}`;
        return dx <= 1 && dz <= 1 && dx + dz > 0 && !visited.has(nKey);
      });

      queue.push(...neighbors);
    }
  }

  return cluster;
}
