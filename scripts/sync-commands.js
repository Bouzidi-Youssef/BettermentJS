// Standalone command sync script. Registers slash command definitions with
// Discord; no database connection needed.

import 'dotenv/config';
import { loadEnv } from '../src/config/env.js';
import { createClient } from '../src/app/client.js';
import { COMMAND_DEFINITIONS } from '../src/app/commands.js';
import { collectCommandData, syncCommands } from '../src/app/command-registry.js';

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      args.help = true;
    } else if (arg === '--guild') {
      args.guildId = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--guild=')) {
      args.guildId = arg.slice('--guild='.length);
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('Usage: node scripts/sync-commands.js [--guild=<id>]');
    return;
  }

  const env = loadEnv();
  const commands = collectCommandData(COMMAND_DEFINITIONS);
  const client = createClient();
  await client.login(env.discord.token);
  try {
    await syncCommands(client, commands, { guildId: args.guildId });
  } finally {
    await client.destroy();
  }
}

import { pathToFileURL } from 'node:url';

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(`Command sync failed: ${error && error.stack ? error.stack : String(error)}`);
    process.exit(1);
  });
}
