import test from 'ava';
import sinon from 'sinon';
import { registerGatherTools, equipBestTool, collectNearbyDrops } from '../src/tools/gather-tools.js';
import { ToolFactory } from '../src/tool-factory.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { BotConnection } from '../src/bot-connection.js';
import type mineflayer from 'mineflayer';
import { Vec3 } from 'vec3';

test('registerGatherTools registers gather-resource and collect-drops', (t) => {
  const mockServer = {
    tool: sinon.stub()
  } as unknown as McpServer;
  const mockConnection = {
    checkConnectionAndReconnect: sinon.stub().resolves({ connected: true })
  } as unknown as BotConnection;
  const factory = new ToolFactory(mockServer, mockConnection);
  const mockBot = {} as Partial<mineflayer.Bot>;
  const getBot = () => mockBot as mineflayer.Bot;

  registerGatherTools(factory, getBot);

  const toolCalls = (mockServer.tool as sinon.SinonStub).getCalls();
  const toolNames = toolCalls.map(call => call.args[0]);

  t.truthy(toolNames.includes('gather-resource'));
  t.truthy(toolNames.includes('collect-drops'));
});

test('equipBestTool picks axe for logs and pickaxe for stone', async (t) => {
  const ironAxe = { name: 'iron_axe', type: 100 };
  const diamondPickaxe = { name: 'diamond_pickaxe', type: 101 };
  const items = [ironAxe, diamondPickaxe];

  const mockBot = {
    inventory: {
      items: () => items as unknown as ReturnType<mineflayer.Bot['inventory']['items']>
    },
    equip: sinon.stub().resolves()
  } as unknown as mineflayer.Bot;

  // Test log
  await equipBestTool(mockBot, { name: 'oak_log' });
  t.truthy((mockBot.equip as sinon.SinonStub).calledWith(ironAxe, 'hand'));

  // Test stone
  (mockBot.equip as sinon.SinonStub).resetHistory();
  await equipBestTool(mockBot, { name: 'deepslate' });
  t.truthy((mockBot.equip as sinon.SinonStub).calledWith(diamondPickaxe, 'hand'));
});

test('collectNearbyDrops pathfinds to item entities and returns count', async (t) => {
  const itemEntity = {
    name: 'item',
    position: new Vec3(10, 64, 10)
  };

  const mockBot = {
    entity: { position: new Vec3(8, 64, 8) },
    nearestEntity: sinon.stub()
      .onFirstCall().returns(itemEntity)
      .onSecondCall().returns(null),
    pathfinder: {
      goto: sinon.stub().resolves()
    }
  } as unknown as mineflayer.Bot;

  const count = await collectNearbyDrops(mockBot, 16);
  t.is(count, 1);
  t.truthy((mockBot.pathfinder.goto as sinon.SinonStub).called);
});
