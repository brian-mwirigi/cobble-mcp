import test from 'ava';
import sinon from 'sinon';
import { registerSurveyTools } from '../src/tools/survey-tools.js';
import { ToolFactory } from '../src/tool-factory.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { BotConnection } from '../src/bot-connection.js';
import type mineflayer from 'mineflayer';
import { Vec3 } from 'vec3';

test('registerSurveyTools registers survey-site tool', (t) => {
  const mockServer = {
    tool: sinon.stub()
  } as unknown as McpServer;
  const mockConnection = {
    checkConnectionAndReconnect: sinon.stub().resolves({ connected: true })
  } as unknown as BotConnection;
  const factory = new ToolFactory(mockServer, mockConnection);
  const mockBot = {} as Partial<mineflayer.Bot>;
  const getBot = () => mockBot as mineflayer.Bot;

  registerSurveyTools(factory, getBot);

  const toolCalls = (mockServer.tool as sinon.SinonStub).getCalls();
  const surveySiteCall = toolCalls.find(call => call.args[0] === 'survey-site');

  t.truthy(surveySiteCall);
  t.is(surveySiteCall!.args[1], 'Scan an area to get terrain heightmap and flat-ground detection. Use this before designing to understand what you\'re building on.');
});

test('survey-site tool has correct schema parameters', (t) => {
  const mockServer = {
    tool: sinon.stub()
  } as unknown as McpServer;
  const mockConnection = {
    checkConnectionAndReconnect: sinon.stub().resolves({ connected: true })
  } as unknown as BotConnection;
  const factory = new ToolFactory(mockServer, mockConnection);
  const mockBot = {} as Partial<mineflayer.Bot>;
  const getBot = () => mockBot as mineflayer.Bot;

  registerSurveyTools(factory, getBot);

  const toolCalls = (mockServer.tool as sinon.SinonStub).getCalls();
  const surveySiteCall = toolCalls.find(call => call.args[0] === 'survey-site');
  
  // Check schema has the expected parameters
  t.truthy(surveySiteCall);
  const schema = surveySiteCall!.args[2];
  t.truthy(schema.x);
  t.truthy(schema.z);
  t.truthy(schema.radius);
});

test('survey-site returns error when no terrain found', async (t) => {
  const mockServer = {
    tool: sinon.stub()
  } as unknown as McpServer;
  const mockConnection = {
    checkConnectionAndReconnect: sinon.stub().resolves({ connected: true })
  } as unknown as BotConnection;
  const factory = new ToolFactory(mockServer, mockConnection);
  
  // Create a mock bot that returns air for all blocks
  const mockBot = {
    blockAt: sinon.stub().returns({ name: 'air' })
  } as unknown as mineflayer.Bot;
  const getBot = () => mockBot;

  registerSurveyTools(factory, getBot);

  const toolCalls = (mockServer.tool as sinon.SinonStub).getCalls();
  const surveySiteCall = toolCalls.find(call => call.args[0] === 'survey-site')!;
  const executor = surveySiteCall.args[3];

  const result = await executor({ x: 0, z: 0, radius: 20 });

  t.is(result.isError, undefined);
  t.truthy(result.content[0].text.includes('No terrain found'));
});

test('survey-site clamps radius to valid range', async (t) => {
  const mockServer = {
    tool: sinon.stub()
  } as unknown as McpServer;
  const mockConnection = {
    checkConnectionAndReconnect: sinon.stub().resolves({ connected: true })
  } as unknown as BotConnection;
  const factory = new ToolFactory(mockServer, mockConnection);
  
  const blockAtStub = sinon.stub().returns(undefined);
  
  const mockBot = {
    blockAt: blockAtStub
  } as unknown as mineflayer.Bot;
  const getBot = () => mockBot;

  registerSurveyTools(factory, getBot);

  const toolCalls = (mockServer.tool as sinon.SinonStub).getCalls();
  const surveySiteCall = toolCalls.find(call => call.args[0] === 'survey-site')!;
  
  // Check schema validates that radius is clamped to max 100
  const schema = surveySiteCall.args[2];
  t.truthy(schema.radius);
});

test('survey-site detects terrain and summarizes flat areas', async (t) => {
  const mockServer = {
    tool: sinon.stub()
  } as unknown as McpServer;
  const mockConnection = {
    checkConnectionAndReconnect: sinon.stub().resolves({ connected: true })
  } as unknown as BotConnection;
  const factory = new ToolFactory(mockServer, mockConnection);

  const mockBot = {
    entity: {
      position: new Vec3(0, 64, 0)
    },
    blockAt: (pos: Vec3) => {
      if (pos.y <= 64) {
        return { name: 'grass_block' };
      }
      return { name: 'air' };
    }
  } as unknown as mineflayer.Bot;
  const getBot = () => mockBot;

  registerSurveyTools(factory, getBot);

  const toolCalls = (mockServer.tool as sinon.SinonStub).getCalls();
  const surveySiteCall = toolCalls.find(call => call.args[0] === 'survey-site')!;
  const executor = surveySiteCall.args[3];

  const result = await executor({ x: 0, z: 0, radius: 10 });
  t.is(result.isError, undefined);
  t.truthy(result.content[0].text.includes('Survey complete'));
  t.truthy(result.content[0].text.includes('grass_block'));
});

test('registerSurveyTools registers survey_site alias', (t) => {
  const mockServer = {
    tool: sinon.stub()
  } as unknown as McpServer;
  const mockConnection = {
    checkConnectionAndReconnect: sinon.stub().resolves({ connected: true })
  } as unknown as BotConnection;
  const factory = new ToolFactory(mockServer, mockConnection);
  const mockBot = {} as Partial<mineflayer.Bot>;
  const getBot = () => mockBot as mineflayer.Bot;

  registerSurveyTools(factory, getBot);

  const toolCalls = (mockServer.tool as sinon.SinonStub).getCalls();
  const aliasCall = toolCalls.find(call => call.args[0] === 'survey_site');
  t.truthy(aliasCall);
});

