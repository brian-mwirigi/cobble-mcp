import test from 'ava';
import sinon from 'sinon';
import { registerSafetyTools, performAutoEat, fleeFromHostiles, setupSafetyWatchdog } from '../src/tools/safety-tools.js';
import { ToolFactory } from '../src/tool-factory.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { BotConnection } from '../src/bot-connection.js';
import type mineflayer from 'mineflayer';
import { Vec3 } from 'vec3';

test('registerSafetyTools registers flee-threats and sleep-or-shelter', (t) => {
  const mockServer = {
    tool: sinon.stub()
  } as unknown as McpServer;
  const mockConnection = {
    checkConnectionAndReconnect: sinon.stub().resolves({ connected: true })
  } as unknown as BotConnection;
  const factory = new ToolFactory(mockServer, mockConnection);
  const mockBot = {} as Partial<mineflayer.Bot>;
  const getBot = () => mockBot as mineflayer.Bot;

  registerSafetyTools(factory, getBot);

  const toolCalls = (mockServer.tool as sinon.SinonStub).getCalls();
  const toolNames = toolCalls.map(call => call.args[0]);

  t.truthy(toolNames.includes('flee-threats'));
  t.truthy(toolNames.includes('sleep-or-shelter'));
});

test('performAutoEat selects high saturation food and consumes it', async (t) => {
  const bread = { name: 'bread' };
  const cookedBeef = { name: 'cooked_beef' };
  const items = [bread, cookedBeef];

  const mockBot = {
    inventory: {
      items: () => items as unknown as ReturnType<mineflayer.Bot['inventory']['items']>
    },
    health: 12,
    food: 10,
    equip: sinon.stub().resolves(),
    consume: sinon.stub().resolves()
  } as unknown as mineflayer.Bot;

  const result = await performAutoEat(mockBot);
  t.true(result);
  // Cooked beef is higher priority than bread
  t.truthy((mockBot.equip as sinon.SinonStub).calledWith(cookedBeef, 'hand'));
  t.truthy((mockBot.consume as sinon.SinonStub).called);
});

test('fleeFromHostiles detects zombie within range and sprints away', async (t) => {
  const zombie = {
    name: 'zombie',
    type: 'mob',
    position: new Vec3(10, 64, 10)
  };

  const mockBot = {
    entity: { position: new Vec3(12, 64, 10) },
    inventory: {
      items: () => [] as unknown as ReturnType<mineflayer.Bot['inventory']['items']>
    },
    nearestEntity: sinon.stub().returns(zombie),
    setControlState: sinon.stub(),
    pathfinder: {
      goto: sinon.stub().resolves()
    },
    health: 6,
    food: 14,
    equip: sinon.stub().resolves(),
    consume: sinon.stub().resolves()
  } as unknown as mineflayer.Bot;

  const result = await fleeFromHostiles(mockBot, 20);
  t.true(result.fled);
  t.is(result.threatName, 'zombie');
  t.truthy((mockBot.setControlState as sinon.SinonStub).calledWith('sprint', true));
  t.truthy((mockBot.pathfinder.goto as sinon.SinonStub).called);
});

test('setupSafetyWatchdog registers health listener', (t) => {
  const onStub = sinon.stub();
  const mockBot = {
    on: onStub
  } as unknown as mineflayer.Bot;

  setupSafetyWatchdog(mockBot);
  t.truthy(onStub.calledWith('health', sinon.match.func));
});
