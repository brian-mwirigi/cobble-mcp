import test from 'ava';
import sinon from 'sinon';
import { registerBuildTools, BuildManager } from '../src/tools/build-tools.js';
import { ToolFactory } from '../src/tool-factory.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { BotConnection } from '../src/bot-connection.js';
import type mineflayer from 'mineflayer';
import { Vec3 } from 'vec3';

test('registerBuildTools registers build, build-status, cancel-build and aliases', (t) => {
  const mockServer = {
    tool: sinon.stub()
  } as unknown as McpServer;
  const mockConnection = {
    checkConnectionAndReconnect: sinon.stub().resolves({ connected: true })
  } as unknown as BotConnection;
  const factory = new ToolFactory(mockServer, mockConnection);
  const mockBot = {} as Partial<mineflayer.Bot>;
  const getBot = () => mockBot as mineflayer.Bot;

  registerBuildTools(factory, getBot);

  const toolCalls = (mockServer.tool as sinon.SinonStub).getCalls();
  const toolNames = toolCalls.map(call => call.args[0]);

  t.truthy(toolNames.includes('build'));
  t.truthy(toolNames.includes('build-status'));
  t.truthy(toolNames.includes('cancel-build'));
  t.truthy(toolNames.includes('mc_build'));
  t.truthy(toolNames.includes('mc_build_status'));
});

test('BuildManager sorts blocks bottom-up by Y and computes bounding box & materials', (t) => {
  const manager = new BuildManager();
  const rawBlocks = [
    { x: 10, y: 66, z: 20, blockType: 'minecraft:glass' },
    { x: 10, y: 64, z: 20, blockType: 'oak_planks' },
    { x: 11, y: 64, z: 20, blockType: 'oak_planks' },
    { x: 10, y: 65, z: 20, blockType: 'oak_planks' }
  ];

  const task = manager.createBuild(rawBlocks, { autoSort: true });

  t.is(task.totalBlocks, 4);
  t.is(task.blocks[0].y, 64);
  t.is(task.blocks[1].y, 64);
  t.is(task.blocks[2].y, 65);
  t.is(task.blocks[3].y, 66);
  t.is(task.blocks[3].blockType, 'glass'); // stripped minecraft: prefix

  t.is(task.materials['oak_planks'], 3);
  t.is(task.materials['glass'], 1);

  t.is(task.bounds.min.x, 10);
  t.is(task.bounds.max.x, 11);
  t.is(task.bounds.min.y, 64);
  t.is(task.bounds.max.y, 66);
});

test('BuildManager applies origin offset correctly', (t) => {
  const manager = new BuildManager();
  const rawBlocks = [
    { x: 0, y: 0, z: 0, blockType: 'stone' },
    { x: 2, y: 3, z: 4, blockType: 'cobblestone' }
  ];

  const task = manager.createBuild(rawBlocks, { origin: { x: 100, y: 64, z: -200 } });

  t.is(task.blocks[0].x, 100);
  t.is(task.blocks[0].y, 64);
  t.is(task.blocks[0].z, -200);

  t.is(task.blocks[1].x, 102);
  t.is(task.blocks[1].y, 67);
  t.is(task.blocks[1].z, -196);
});

test('build tool returns immediately with buildId and summary', async (t) => {
  const mockServer = {
    tool: sinon.stub()
  } as unknown as McpServer;
  const mockConnection = {
    checkConnectionAndReconnect: sinon.stub().resolves({ connected: true })
  } as unknown as BotConnection;
  const factory = new ToolFactory(mockServer, mockConnection);
  const mockBot = {
    blockAt: sinon.stub().returns({ name: 'air' }),
    entity: { position: new Vec3(0, 64, 0) }
  } as unknown as mineflayer.Bot;
  const getBot = () => mockBot;

  registerBuildTools(factory, getBot);

  const toolCalls = (mockServer.tool as sinon.SinonStub).getCalls();
  const buildCall = toolCalls.find(call => call.args[0] === 'build')!;
  const executor = buildCall.args[3];

  const result = await executor({
    blocks: [
      { x: 0, y: 64, z: 0, blockType: 'stone' },
      { x: 0, y: 65, z: 0, blockType: 'stone' }
    ]
  });

  t.is(result.isError, undefined);
  t.truthy(result.content[0].text.includes('Build task started successfully'));
  t.truthy(result.content[0].text.includes('Total blocks: 2'));
  t.truthy(result.content[0].text.includes('stone: 2'));
});

test('build-status reports accurate progress and cancellation', async (t) => {
  const mockServer = {
    tool: sinon.stub()
  } as unknown as McpServer;
  const mockConnection = {
    checkConnectionAndReconnect: sinon.stub().resolves({ connected: true })
  } as unknown as BotConnection;
  const factory = new ToolFactory(mockServer, mockConnection);
  const mockBot = {
    blockAt: sinon.stub().returns({ name: 'air' }),
    entity: { position: new Vec3(0, 64, 0) },
    pathfinder: { stop: sinon.stub() }
  } as unknown as mineflayer.Bot;
  const getBot = () => mockBot;

  registerBuildTools(factory, getBot);

  const toolCalls = (mockServer.tool as sinon.SinonStub).getCalls();
  const buildCall = toolCalls.find(call => call.args[0] === 'build')!;
  const statusCall = toolCalls.find(call => call.args[0] === 'build-status')!;
  const cancelCall = toolCalls.find(call => call.args[0] === 'cancel-build')!;

  // Check initial empty status
  const emptyStatus = await statusCall.args[3]({});
  t.truthy(emptyStatus.content[0].text.includes('No active or previous build task'));

  // Start build
  const startResult = await buildCall.args[3]({
    blocks: [{ x: 5, y: 64, z: 5, blockType: 'oak_planks' }]
  });
  t.truthy(startResult.content[0].text.includes('Build task started'));

  // Check status after start
  const activeStatus = await statusCall.args[3]({});
  t.truthy(activeStatus.content[0].text.includes('Build Status ['));

  // Cancel build
  const cancelResult = await cancelCall.args[3]({});
  t.truthy(cancelResult.content[0].text.includes('cancelled successfully'));
});
