// Bot entry point. Hosting panels (e.g. Heavencloude) expect `index.js`
// at the project root; the real bootstrap lives in src/index.js.

import { main } from './src/index.js';

main().catch((error) => {
  console.error(`Fatal startup error: ${error && error.stack ? error.stack : String(error)}`);
  process.exit(1);
});
