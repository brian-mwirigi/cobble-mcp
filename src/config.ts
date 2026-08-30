import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';

export interface ServerConfig {
  host: string;
  port: number;
  username: string;
}

export function parseConfig(): ServerConfig {
  const defaultHost = process.env.MINECRAFT_HOST || 'localhost';
  const defaultPort = process.env.MINECRAFT_PORT ? Number(process.env.MINECRAFT_PORT) : 25565;
  const defaultUsername = process.env.MINECRAFT_USERNAME || 'LLMBot';

  return yargs(hideBin(process.argv))
    .option('host', {
      type: 'string',
      description: 'Minecraft server host',
      default: defaultHost
    })
    .option('port', {
      type: 'number',
      description: 'Minecraft server port',
      default: defaultPort
    })
    .option('username', {
      type: 'string',
      description: 'Bot username',
      default: defaultUsername
    })
    .help()
    .alias('help', 'h')
    .parseSync();
}
