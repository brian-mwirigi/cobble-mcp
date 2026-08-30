import test from 'ava';
import sinon from 'sinon';
import { registerCombatTools, equipBestWeapon, autoEquipArmor } from '../src/tools/combat-tools.js';
import { ToolFactory } from '../src/tool-factory.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { BotConnection } from '../src/bot-connection.js';
import type mineflayer from 'mineflayer';

test('registerCombatTools registers attack-entity, eat-food, and health-status', (t) => {
  const mockServer = {
    tool: sinon.stub()
  } as unknown as McpServer;
  const mockConnection = {
    checkConnectionAndReconnect: sinon.stub().resolves({ connected: true })
  } as unknown as BotConnection;
  const factory = new ToolFactory(mockServer, mockConnection);
  const mockBot = {} as Partial<mineflayer.Bot>;
  const getBot = () => mockBot as mineflayer.Bot;

  registerCombatTools(factory, getBot);

  const toolCalls = (mockServer.tool as sinon.SinonStub).getCalls();
  const toolNames = toolCalls.map(call => call.args[0]);

  t.truthy(toolNames.includes('attack-entity'));
  t.truthy(toolNames.includes('eat-food'));
  t.truthy(toolNames.includes('health-status'));
});

test('equipBestWeapon picks diamond sword over iron axe', async (t) => {
  const ironAxe = { name: 'iron_axe' };
  const diamondSword = { name: 'diamond_sword' };
  const items = [ironAxe, diamondSword];

  const mockBot = {
    inventory: {
      items: () => items as unknown as ReturnType<mineflayer.Bot['inventory']['items']>
    },
    equip: sinon.stub().resolves()
  } as unknown as mineflayer.Bot;

  await equipBestWeapon(mockBot);
  t.truthy((mockBot.equip as sinon.SinonStub).calledWith(diamondSword, 'hand'));
});

test('autoEquipArmor equips highest tier armor pieces', async (t) => {
  const diamondChest = { name: 'diamond_chestplate' };
  const ironHelmet = { name: 'iron_helmet' };
  const items = [diamondChest, ironHelmet];

  const mockBot = {
    inventory: {
      items: () => items as unknown as ReturnType<mineflayer.Bot['inventory']['items']>
    },
    equip: sinon.stub().resolves()
  } as unknown as mineflayer.Bot;

  await autoEquipArmor(mockBot);
  t.truthy((mockBot.equip as sinon.SinonStub).calledWith(ironHelmet, 'head'));
  t.truthy((mockBot.equip as sinon.SinonStub).calledWith(diamondChest, 'torso'));
});
