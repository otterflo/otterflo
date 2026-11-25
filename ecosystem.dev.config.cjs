// pm2 config for local development: the `app` service in .docker/docker-compose.dev.yml
// runs `pm2-runtime ecosystem.dev.config.cjs`. Each tool's JS entry point starts directly,
// without a `pnpm run` wrapper process.
const path = require('node:path');

const root = __dirname;
const pkg = (dir) => path.join(root, dir);
const bin = (dir, entry) => path.join(root, dir, 'node_modules', entry);

const apps = [
  // @otterflo/design's build (packages/design/dist), which the API imports, kept up to date. The
  // deps service builds it first; the web app reads the package's source instead.
  {
    name: 'design',
    cwd: pkg('packages/design'),
    script: bin('packages/design', 'typescript/bin/tsc'),
    args: '-p tsconfig.build.json --watch --preserveWatchOutput',
  },
  {
    name: 'api',
    cwd: pkg('apps/api'),
    script: bin('apps/api', '@nestjs/cli/bin/nest.js'),
    args: 'start --watch',
  },
  {
    name: 'web',
    cwd: pkg('apps/web'),
    script: bin('apps/web', 'vite/bin/vite.js'),
    args: '--host 0.0.0.0 --port 4301 --strictPort',
  },
  // The runner (apps/runner) runs in its own container, `runner`: it has the Docker socket, for
  // the runs' sandboxes, which the API and the web app must not see.
];

module.exports = {
  apps: apps.map((app) => ({
    interpreter: 'node',
    // The tools watch files themselves; pm2 only restarts them if they crash.
    watch: false,
    autorestart: true,
    restart_delay: 2000,
    kill_timeout: 5000,
    ...app,
  })),
};
