import test from 'ava';
import sinon from 'sinon';
import { CompanionBrain } from '../src/companion/companion-brain.js';
import type mineflayer from 'mineflayer';
import { Vec3 } from 'vec3';

test('CompanionBrain initializes and registers chat and entityHurt listeners', (t) => {
  const onStub = sinon.stub();
  const mockBot = {
    on: onStub,
    entity: { position: new Vec3(0, 64, 0) }
  } as unknown as mineflayer.Bot;

  const brain = new CompanionBrain(mockBot);
  brain.start();

  t.truthy(onStub.calledWith('chat', sinon.match.func));
  t.truthy(onStub.calledWith('entityHurt', sinon.match.func));

  brain.stop();
  t.pass();
});

test('CompanionBrain responds to chat when AI is not configured', async (t) => {
  const chatStub = sinon.stub();
  let chatHandler: ((user: string, msg: string) => Promise<void>) | null = null;

  const mockBot = {
    username: 'AntigravityBot',
    on: sinon.stub().callsFake((evt, fn) => {
      if (evt === 'chat') chatHandler = fn;
    }),
    chat: chatStub,
    entity: { position: new Vec3(0, 64, 0) },
    players: {}
  } as unknown as mineflayer.Bot;

  const brain = new CompanionBrain(mockBot);
  t.truthy(chatHandler);

  if (chatHandler) {
    await (chatHandler as (u: string, m: string) => Promise<void>)('KingJohnUhn', 'hello');
    t.pass();
  }

  brain.stop();
});
