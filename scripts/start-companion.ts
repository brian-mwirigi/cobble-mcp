import mineflayer from 'mineflayer';
import pathfinderPkg from 'mineflayer-pathfinder';
const { pathfinder, Movements } = pathfinderPkg;
import minecraftData from 'minecraft-data';
import { setupSafetyWatchdog } from '../src/tools/safety-tools.js';
import { CompanionBrain } from '../src/companion/companion-brain.js';

const host = process.env.MINECRAFT_HOST || 'CIAHITLIST.aternos.me';
const port = process.env.MINECRAFT_PORT ? Number(process.env.MINECRAFT_PORT) : 62112;
const username = process.env.MINECRAFT_USERNAME || 'AntigravityBot';

console.log(`Starting 24/7 Autonomous Companion on ${host}:${port} as ${username}...`);

let bot: mineflayer.Bot | null = null;
let companion: CompanionBrain | null = null;

function connect() {
  bot = mineflayer.createBot({
    host,
    port,
    username,
    plugins: { pathfinder }
  });

  let reconnectTimer: NodeJS.Timeout | null = null;

  const scheduleReconnect = () => {
    if (reconnectTimer) return;
    console.log('Reconnecting in 5s...');
    if (companion) {
      companion.stop();
      companion = null;
    }
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, 5000);
  };

  bot.once('spawn', () => {
    const pos = bot?.entity?.position;
    if (pos) {
      console.log(`Companion spawned at (${Math.round(pos.x)}, ${Math.round(pos.y)}, ${Math.round(pos.z)})!`);
    } else {
      console.log('Companion spawned in world!');
    }

    const mcData = minecraftData(bot!.version || '1.20.4');
    const defaultMove = new Movements(bot!, mcData);
    bot!.pathfinder.setMovements(defaultMove);

    setupSafetyWatchdog(bot!);

    companion = new CompanionBrain(bot!);
    companion.start();

    bot!.chat("Antigravity Companion active! I'm right here with you. Type in chat to guide me.");
  });

  bot.on('kicked', reason => {
    console.error(`Kicked: ${reason}`);
    scheduleReconnect();
  });

  bot.on('error', err => {
    console.error(`Bot error: ${err.message}`);
  });

  bot.on('end', () => {
    console.log(`Disconnected from server.`);
    scheduleReconnect();
  });
}

connect();
