import { config } from "@n8n/node-cli/eslint";

// n8n's community-node rules apply to what ships in the package. The tests and
// the vitest config are not published, and they read fixtures from disk.
export default [...config, { ignores: ["test/**", "vitest.config.ts"] }];
